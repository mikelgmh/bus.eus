import type { TransportProvider, ProviderStopTime, ProviderVehiclePosition, ProviderAlert } from "../types";
import { XMLParser } from "fast-xml-parser";
import AdmZip from "adm-zip";
import { db } from "../../db";
import { lines, operators, stops, lineStops, vehiclePositions } from "../../db/schema";
import { eq, and, sql, inArray, notInArray } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { buildTimetable, computeServiceDayTypes, parseTimetableCsv, DAY_TYPES, type DayType, type Timetable } from "../../services/timetable";

const COMPANY = "kbus";
const FETCH_TIMEOUT = 120_000;
const NAP_API_BASE = "https://nap.transportes.gob.es/api";
const NAP_FICHERO_ID_KBUS = 2068;

const SIRI_VEHICLES = "https://ctb-siri.s3.eu-south-2.amazonaws.com/kbus-vehicle-positions.xml";
const SIRI_ALERTS = "https://ctb-siri.s3.eu-south-2.amazonaws.com/kbus-service-alerts.xml";
const GTFS_ZIP_FALLBACK = "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/kbus.zip";
const STOP_TIMES_API = "https://www.kbus.eus/getNodeTime.php?node=";
const KBUS_PAGE_DATA = "https://www.kbus.eus/page-data/proximo-bus/page-data.json";

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
    isArray: (name) =>
        ["LINEA", "ORDUTEGIA", "IBILBIDEA", "UDALERRIA", "GUNEA", "VehicleActivity", "TARIFA",
         "PtSituationElement", "Summary", "Description", "AffectedVehicleJourney"].includes(name),
});

// Mapping from stop name → all kbus numeric node IDs (a stop can have different IDs per direction)
let stopNameToNodes: Map<string, Set<string>> | null = null;
// Node ID → coordinates (from the kbus website), used to disambiguate stops that
// share a name but are different physical nodes (e.g. "Zuazo" horario vs antihorario)
let nodeCoords: Map<string, { lat: number; lon: number }> = new Map();
let mappingPromise: Promise<void> | null = null;

// In-memory cache: line code → derived destination name
const lineDestinyCache = new Map<string, string>();

// In-memory GTFS schedule built during syncStops, used as fallback in fetchStopTimes
let gtfsSchedule: Map<string, Array<{ lineCode: string; arrivalSeconds: number; tripId: string }>> | null = null;

// Full per-stop, per-line, per-day-type timetable (GTFS), used by the timetable endpoint
let kbusTimetable: Timetable | null = null;
let kbusTimetablePromise: Promise<void> | null = null;

// Exported for testing — resets the cached stop mapping and GTFS schedule
export function __resetStopMappingForTest() {
    stopNameToNodes = null;
    nodeCoords = new Map();
    mappingPromise = null;
}

export function _resetKbusGtfsCache() {
    gtfsSchedule = null;
    kbusTimetable = null;
}

function normalizeStopName(name: string): string {
    return name.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").replace(/\(/g, "(").replace(/\)/g, ")");
}

async function loadMapping(): Promise<void> {
    if (stopNameToNodes) return;
    stopNameToNodes = new Map();

    try {
        const res = await fetch(KBUS_PAGE_DATA, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json() as any;
        const edges = data?.result?.data?.lineas?.edges ?? [];

        for (const e of edges) {
            for (const ruta of (e.node?.rutas ?? [])) {
                for (const p of (ruta.paradas ?? [])) {
                    const name = normalizeStopName(p.nombre as string);
                    const label = p.label as string;
                    if (!stopNameToNodes.has(name)) stopNameToNodes.set(name, new Set());
                    stopNameToNodes.get(name)!.add(label);
                    const lat = parseFloat(p.coord?.lat);
                    const lon = parseFloat(p.coord?.lon);
                    if (isFinite(lat) && isFinite(lon)) nodeCoords.set(label, { lat, lon });
                    const simple = name.replace(/\([^)]*\)/g, "").trim();
                    if (simple !== name) {
                        if (!stopNameToNodes.has(simple)) stopNameToNodes.set(simple, new Set());
                        stopNameToNodes.get(simple)!.add(label);
                    }
                }
            }
        }
        logger.info({ stops: stopNameToNodes.size }, "kbus: loaded stop mapping");
    } catch (e) {
        logger.error(e as Error, "kbus: failed to load stop mapping");
    }
}

async function ensureStopMapping(): Promise<Map<string, Set<string>>> {
    if (stopNameToNodes) return stopNameToNodes;
    if (mappingPromise) { await mappingPromise; return stopNameToNodes ?? new Map(); }
    mappingPromise = loadMapping();
    await mappingPromise;
    return stopNameToNodes ?? new Map();
}

/** Maps GTFS stop_ids to kbus numeric node IDs (closest node by coordinates). */
function buildGtfsToNode(
    stopsData: Array<Record<string, string>>,
    nameToNodes: Map<string, Set<string>>,
    nodeCoords: Map<string, { lat: number; lon: number }>,
): Map<string, string> {
    const gtfsToNode = new Map<string, string>();
    let fallbackId = 9000;
    for (const s of stopsData) {
        const origName = normalizeStopName(s.stop_name || "");
        const simpleName = origName.replace(/\([^)]*\)/g, "").trim();

        let nodeSet = nameToNodes.get(origName);
        if (!nodeSet || nodeSet.size === 0) nodeSet = nameToNodes.get(simpleName);
        if (!nodeSet || nodeSet.size === 0) {
            for (const [mapName, nodes] of nameToNodes) {
                if (mapName.includes(simpleName) || simpleName.includes(mapName)) { nodeSet = nodes; break; }
            }
        }

        if (nodeSet && nodeSet.size > 0) {
            // Pick the node whose coordinates are closest to the GTFS stop.
            const sLat = parseFloat(s.stop_lat || "");
            const sLon = parseFloat(s.stop_lon || "");
            let bestNode: string | null = null;
            let bestDist = Infinity;
            for (const n of nodeSet) {
                const c = nodeCoords.get(n);
                if (c && isFinite(sLat) && isFinite(sLon)) {
                    const d = (c.lat - sLat) ** 2 + (c.lon - sLon) ** 2;
                    if (d < bestDist) { bestDist = d; bestNode = n; }
                } else if (!bestNode) {
                    bestNode = n; // no coordinates available → first node as fallback
                }
            }
            gtfsToNode.set(s.stop_id, bestNode!);
        } else {
            gtfsToNode.set(s.stop_id, String(fallbackId++));
        }
    }
    return gtfsToNode;
}

/** Builds the full per-stop timetable from the cached/downloaded GTFS, on demand. */
function ensureKbusTimetable(): Promise<void> {
    if (kbusTimetable) return Promise.resolve();
    if (!kbusTimetablePromise) {
        kbusTimetablePromise = (async () => {
            try {
                const nameToNodes = await ensureStopMapping();
                const dir = await downloadAndParseGtfs();
                const stopsData = readCsv(join(dir, "stops.txt"));
                const gtfsToNode = buildGtfsToNode(stopsData, nameToNodes, nodeCoords);
                const tripsData = readCsv(join(dir, "trips.txt"));
                const stopTimesData = readCsv(join(dir, "stop_times.txt"));
                const routes = readCsv(join(dir, "routes.txt"));
                const routeToLine = new Map<string, string>();
                for (const r of routes) routeToLine.set(r.route_id, mergeLineCode(r.route_short_name || r.route_id));
                const calendarRows = parseTimetableCsv(readFileSync(join(dir, "calendar.txt"), "utf8"));
                const serviceDayTypes = computeServiceDayTypes(calendarRows, parseTimetableCsv(readFileSync(join(dir, "calendar_dates.txt"), "utf8")));
                kbusTimetable = buildTimetable({
                    trips: tripsData,
                    stopTimes: stopTimesData,
                    serviceDayTypes,
                    resolveStop: (stopId) => gtfsToNode.get(stopId) || null,
                    resolveLine: (routeId) => routeToLine.get(routeId) || null,
                });
                logger.info({ stops: kbusTimetable.size }, "kbus: timetable built (lazy)");
            } catch (e) {
                logger.warn(e as Error, "kbus: lazy timetable build failed");
            } finally {
                kbusTimetablePromise = null;
            }
        })();
    }
    return kbusTimetablePromise;
}

async function fetchXml(url: string): Promise<string | null> {
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
        if (!res.ok) return null;
        return res.text();
    } catch (e) {
        logger.error(e as Error, "kbus fetch error: %s", url);
        return null;
    }
}

function parseCsvLine(line: string, delimiter: string): string[] {
    const parts: string[] = [];
    let current = "";
    let inQuotes = false;
    for (const ch of line) {
        if (ch === '"') { inQuotes = !inQuotes; continue; }
        if (ch === delimiter && !inQuotes) { parts.push(current.trim()); current = ""; continue; }
        current += ch;
    }
    parts.push(current.trim());
    return parts;
}

function detectDelimiter(header: string): string {
    const semicolons = (header.match(/;/g) || []).length;
    const commas = (header.match(/,/g) || []).length;
    return semicolons >= commas ? ";" : ",";
}

function readCsv(path: string): Array<Record<string, string>> {
    if (!existsSync(path)) return [];
    const text = readFileSync(path, "utf8");
    const rows = text.split("\n").map((r) => r.trim()).filter(Boolean);
    if (rows.length < 2) return [];
    const delimiter = detectDelimiter(rows[0]);
    const headers = parseCsvLine(rows[0], delimiter);
    return rows.slice(1).map((r) => {
        const vals = parseCsvLine(r, delimiter);
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
        return obj;
    });
}

const GTFS_TMPDIR_KBUS = join(tmpdir(), "kbus-gtfs");
const LAST_SYNC_FILE_KBUS = join(GTFS_TMPDIR_KBUS, ".lastsync");
const ONE_DAY_MS = 86_400_000;

function hasFreshCacheKbus(): boolean {
    try {
        if (!existsSync(LAST_SYNC_FILE_KBUS)) return false;
        const ts = parseInt(readFileSync(LAST_SYNC_FILE_KBUS, "utf8").trim(), 10);
        if (isNaN(ts)) return false;
        return Date.now() - ts < ONE_DAY_MS;
    } catch {
        return false;
    }
}

async function getNapDownloadUrlKbus(): Promise<string | null> {
    const apiKey = process.env.NAP_API_KEY;
    if (!apiKey) {
        logger.warn("kbus: NAP_API_KEY not set, falling back to S3");
        return null;
    }
    try {
        const res = await fetch(`${NAP_API_BASE}/Fichero/downloadLink/${NAP_FICHERO_ID_KBUS}`, {
            headers: { ApiKey: apiKey, accept: "application/json" },
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) {
            logger.warn({ status: res.status }, "kbus: NAP API returned error");
            return null;
        }
        return await res.json() as string;
    } catch (e) {
        logger.warn(e, "kbus: failed to get NAP download URL");
        return null;
    }
}

async function downloadAndParseGtfs() {
    const tmpDir = GTFS_TMPDIR_KBUS;

    if (hasFreshCacheKbus() && existsSync(join(tmpDir, "routes.txt"))) {
        return tmpDir;
    }

    if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(tmpDir, { recursive: true });

    const napUrl = await getNapDownloadUrlKbus();
    const url = napUrl ?? GTFS_ZIP_FALLBACK;
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
    const buf = Buffer.from(await res.arrayBuffer());
    const zipPath = join(tmpDir, "kbus.zip");
    writeFileSync(zipPath, buf);

    const zip = new AdmZip(zipPath);
    zip.extractAllTo(tmpDir, true);
    writeFileSync(LAST_SYNC_FILE_KBUS, String(Date.now()));

    return tmpDir;
}

export function mergeLineCode(code: string): string {
    return code;
}

export function mergeDescription(_code: string, origDesc: string): string {
    return origDesc;
}

export function lineDirection(routeIdOrCode: string): string {
    if (routeIdOrCode === "S-H" || routeIdOrCode === "H") return "ida";
    if (routeIdOrCode === "S-AH" || routeIdOrCode === "AH") return "vuelta";
    return "ida";
}

/** Compute upcoming stop times from the GTFS static schedule (fallback) */
async function computeGtfsTimesKbus(stopCode: string): Promise<ProviderStopTime[]> {
    if (!gtfsSchedule) return [];
    const entries = gtfsSchedule.get(stopCode);
    if (!entries || entries.length === 0) return [];
    const now = new Date();
    const currentSecs = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    const byLine = new Map<string, number[]>();
    for (const e of entries) {
        if (!byLine.has(e.lineCode)) byLine.set(e.lineCode, []);
        byLine.get(e.lineCode)!.push(e.arrivalSeconds);
    }
    const results: ProviderStopTime[] = [];
    for (const [lineCode, arrivals] of byLine) {
        arrivals.sort((a, b) => a - b);
        const distinct = Array.from(new Set(arrivals));
        let nextIdx = distinct.findIndex((s) => s >= currentSecs);
        let nextSecs: number;
        let secondSecs: number | undefined;
        if (nextIdx >= 0) {
            nextSecs = distinct[nextIdx];
            secondSecs = distinct.length > nextIdx + 1 ? distinct[nextIdx + 1] : undefined;
        } else {
            nextSecs = distinct[0] + 86400;
            secondSecs = distinct.length > 1 ? distinct[1] + 86400 : undefined;
        }
        const diffMin = Math.round((nextSecs - currentSecs) / 60);
        const mins2 = secondSecs !== undefined ? Math.round((secondSecs - currentSecs) / 60) : 0;
        results.push({
            line: lineCode,
            minutes: [Math.max(0, diffMin), Math.max(0, mins2)],
            destiny: lineCode,
        });
    }
    return results;
}

class KbusProvider implements TransportProvider {
    id = COMPANY;
    name = "Kbus";
    color = "#f77f00";
    url = "kbus.eus";

    async syncLines(): Promise<void> {
        try {
            const dir = await downloadAndParseGtfs();
            const routes = readCsv(join(dir, "routes.txt"));

            if (!routes.length) { logger.warn("kbus: no routes found in GTFS"); return; }

            await db.insert(operators).values({ code: COMPANY, name: "Kbus", company: COMPANY }).onConflictDoNothing();

            const seen = new Set<string>();
            for (const r of routes) {
                const routeCode = mergeLineCode(r.route_short_name || r.route_id);
                if (!routeCode || seen.has(routeCode)) continue;
                seen.add(routeCode);
                await db.insert(lines).values({
                    code: routeCode,
                    description: mergeDescription(r.route_short_name || r.route_id, r.route_long_name || routeCode),
                    operatorCode: COMPANY,
                    company: COMPANY,
                }).onConflictDoUpdate({
                    target: lines.code,
                    set: { description: mergeDescription(r.route_short_name || r.route_id, r.route_long_name || routeCode), operatorCode: COMPANY, company: COMPANY },
                });
            }
            // Remove lines that no longer exist in the current GTFS (e.g. renamed routes)
            const staleLines = await db.select({ code: lines.code }).from(lines)
                .where(and(eq(lines.company, COMPANY), notInArray(lines.code, [...seen])));
            if (staleLines.length) {
                await db.delete(lineStops).where(inArray(lineStops.lineCode, staleLines.map((s) => s.code)));
                await db.delete(lines).where(and(eq(lines.company, COMPANY), notInArray(lines.code, [...seen])));
                logger.info({ removed: staleLines.map((s) => s.code) }, "kbus: removed stale lines");
            }
            logger.info({ count: routes.length }, "kbus: lines synced");
        } catch (e) {
            logger.error(e, "kbus: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        try {
            // Load the kbus website mapping (stop name → set of numeric node IDs)
            const nameToNodes = await ensureStopMapping();
            if (nameToNodes.size === 0) {
                logger.warn("kbus: no stop mapping available, cannot sync stops");
                return;
            }
            const dir = await downloadAndParseGtfs();
            const stopsData = readCsv(join(dir, "stops.txt"));

            // Build mapping from GTFS stop_id (text name) → node ID
            const gtfsToNode = buildGtfsToNode(stopsData, nameToNodes, nodeCoords);

            let inserted = 0;
            const syncedStopCodes = new Set<string>();
            for (const s of stopsData) {
                const nodeId = gtfsToNode.get(s.stop_id);
                if (!nodeId) continue;
                syncedStopCodes.add(nodeId);
                try {
                    await db.insert(stops).values({
                        code: nodeId,
                        name: s.stop_name || "Parada " + nodeId,
                        municipality: null,
                        latitude: s.stop_lat || null,
                        longitude: s.stop_lon || null,
                        company: COMPANY,
                    }).onConflictDoUpdate({
                        target: stops.code,
                        set: { name: s.stop_name || "Parada " + nodeId, latitude: s.stop_lat || null, longitude: s.stop_lon || null, company: COMPANY },
                    });
                    inserted++;
                } catch (e) { logger.error(e, "kbus: stop %s", nodeId); }
            }
            const mappedFromApi = [...gtfsToNode.values()].filter((id) => parseInt(id) < 9000).length;
            logger.info({ total: stopsData.length, inserted, mappedFromApi, fallback: gtfsToNode.size - mappedFromApi }, "kbus: stops synced");

            // Sync line-stops from trips + stop_times (using node IDs)
            const tripsData = readCsv(join(dir, "trips.txt"));
            const stopTimesData = readCsv(join(dir, "stop_times.txt"));

            const routeToLine = new Map<string, string>();
            const routes = readCsv(join(dir, "routes.txt"));
            for (const r of routes) {
                const merged = mergeLineCode(r.route_short_name || r.route_id);
                routeToLine.set(r.route_id, merged);
            }

            const tripInfo = new Map<string, { lineCode: string; routeId: string }>();
            for (const t of tripsData) {
                const routeId = t.route_id;
                const lineCode = routeToLine.get(routeId) || routeId;
                tripInfo.set(t.trip_id, { lineCode, routeId });
            }

            // Build GTFS schedule cache for fallback in fetchStopTimes
            const schedule = new Map<string, Array<{ lineCode: string; arrivalSeconds: number; tripId: string }>>();
            for (const st of stopTimesData) {
                const info = tripInfo.get(st.trip_id);
                if (!info) continue;
                const nodeId = gtfsToNode.get(st.stop_id);
                if (!nodeId) continue;
                const parts = (st.arrival_time || "00:00:00").split(":");
                let secs = parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + parseInt(parts[2]);
                if (secs >= 86400) secs -= 86400;
                if (!schedule.has(nodeId)) schedule.set(nodeId, []);
                schedule.get(nodeId)!.push({ lineCode: info.lineCode, arrivalSeconds: secs, tripId: st.trip_id });
            }
            gtfsSchedule = schedule;

            // Build full per-stop timetable (GTFS) for the timetable endpoint
            try {
                const calendarRows = parseTimetableCsv(readFileSync(join(dir, "calendar.txt"), "utf8"));
                const serviceDayTypes = computeServiceDayTypes(calendarRows, parseTimetableCsv(readFileSync(join(dir, "calendar_dates.txt"), "utf8")));
                kbusTimetable = buildTimetable({
                    trips: tripsData,
                    stopTimes: stopTimesData,
                    serviceDayTypes,
                    resolveStop: (stopId) => gtfsToNode.get(stopId) || null,
                    resolveLine: (routeId) => routeToLine.get(routeId) || null,
                });
                logger.info({ stops: kbusTimetable.size }, "kbus: timetable built");
            } catch (e) {
                logger.warn(e as Error, "kbus: failed to build timetable");
            }

            const lineStopOrder = new Map<string, Array<{ stopCode: string; order: number; dir: string }>>();
            for (const st of stopTimesData) {
                const info = tripInfo.get(st.trip_id);
                if (!info) continue;
                const key = info.lineCode;
                if (!lineStopOrder.has(key)) lineStopOrder.set(key, []);
                const nodeId = gtfsToNode.get(st.stop_id) || st.stop_id;
                const dir = lineDirection(info.routeId);
                lineStopOrder.get(key)!.push({ stopCode: nodeId, order: parseInt(st.stop_sequence || "0"), dir });
            }

            const allLineStops: Array<{ lineCode: string; stopCode: string; orderIndex: number; direction: string }> = [];
            for (const [lineCode, _stops] of lineStopOrder) {
                // Separate stops by direction
                const seen = new Map<string, Set<string>>(); // dir → Set<stopCode>
                for (const s of _stops) {
                    if (!seen.has(s.dir)) seen.set(s.dir, new Set());
                    if (seen.get(s.dir)!.has(s.stopCode)) continue;
                    seen.get(s.dir)!.add(s.stopCode);
                    allLineStops.push({ lineCode, stopCode: s.stopCode, orderIndex: s.order, direction: s.dir });
                }
            }

            let lineStopsInserted = 0;
            if (allLineStops.length) {
                await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);
                for (let i = 0; i < allLineStops.length; i += 500) {
                    await db.insert(lineStops).values(allLineStops.slice(i, i + 500));
                    lineStopsInserted += Math.min(500, allLineStops.length - i);
                }
            }
            logger.info({ lineStopsInserted }, "kbus: line-stops synced");

            // Remove stops that no longer exist in the current GTFS (orphan/name-coded duplicates)
            if (syncedStopCodes.size) {
                const keep = new Set(syncedStopCodes);
                const refs = await db.select({ code: lineStops.stopCode }).from(lineStops);
                for (const r of refs) keep.add(r.code);
                await db.delete(stops).where(and(eq(stops.company, COMPANY), notInArray(stops.code, [...keep])));
            }

            // Keep GTFS files cached in tmpdir
        } catch (e) {
            logger.error(e, "kbus: stops sync failed");
        }
    }

    async getTimetable(stopCode: string, line: string): Promise<Record<"laborables" | "sabado" | "domingo", number[]> | null> {
        await ensureKbusTimetable();
        if (!kbusTimetable) {
            logger.warn("kbus: timetable not available");
            return null;
        }
        const byLine = kbusTimetable.get(stopCode);
        if (!byLine) return null;

        // The realtime API reports the circular as "CIRCULAR", but the GTFS uses
        // S-H (horario) and S-AH (antihorario) — merge both directions.
        if (line === "CIRCULAR") {
            const merged: Record<DayType, number[]> = { laborables: [], sabado: [], domingo: [] };
            for (const l of ["S-H", "S-AH"]) {
                const d = byLine.get(l);
                if (d) for (const day of DAY_TYPES) merged[day].push(...d[day]);
            }
            for (const day of DAY_TYPES) merged[day].sort((a, b) => a - b);
            return DAY_TYPES.some((d) => merged[d].length > 0) ? merged : null;
        }

        const byDay = byLine.get(line);
        if (byDay) return { laborables: byDay.laborables, sabado: byDay.sabado, domingo: byDay.domingo };

        // Fallback: if this stop has a single GTFS line, the realtime code may
        // just differ from it — return that one.
        const keys = [...byLine.keys()];
        if (keys.length === 1) {
            const d = byLine.get(keys[0])!;
            return { laborables: d.laborables, sabado: d.sabado, domingo: d.domingo };
        }
        return null;
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        const mapping = await ensureStopMapping();
        // Collect all node IDs to try for this stop
        const nodesToTry = new Set<string>();

        // 1. Try the stopCode directly (it might be a node ID)
        if (/^\d+$/.test(stopCode)) nodesToTry.add(stopCode);

        // 2. Look up the stop code in the mapping by name
        const name = stopCode.trim().toLowerCase();
        const namedNodes = mapping.get(name);
        if (namedNodes) for (const n of namedNodes) nodesToTry.add(n);

        // 3. Try to find by matching the stop name from DB
        let stopNameFromDb = "";
        try {
            const [stop] = await db.select({ name: stops.name }).from(stops).where(eq(stops.code, stopCode)).limit(1);
            if (stop?.name) {
                stopNameFromDb = normalizeStopName(stop.name);
                const dbNodes = mapping.get(stopNameFromDb);
                if (dbNodes) for (const n of dbNodes) nodesToTry.add(n);
            }
        } catch {}

        // 4. Try the base name to find all direction variants (e.g., "zuazo" → "zuazo (sentido horario)", "zuazo (sentido antihorario)")
        const baseName = (stopNameFromDb || name).replace(/\([^)]*\)/g, "").trim();
        for (const [mapName, mapNodes] of mapping) {
            if (mapName.includes(baseName) || baseName.includes(mapName)) {
                for (const n of mapNodes) nodesToTry.add(n);
            }
        }

        if (nodesToTry.size === 0) return [];

        // Try each node ID and merge results (dedup by line)
        const results: ProviderStopTime[] = [];
        const seenLines = new Set<string>();

        for (const nodeId of nodesToTry) {
            try {
                const url = STOP_TIMES_API + nodeId;
                const res = await fetch(url, {
                    headers: { accept: "application/json" },
                    signal: AbortSignal.timeout(10000),
                });
                if (!res.ok) continue;
                const data = await res.json() as Array<{ linea: string; vh_first: { direccion: string; tiempo: number }; vh_second?: { direccion: string; tiempo: number } }>;
                if (!Array.isArray(data)) continue;

                for (const item of data) {
                    if (item.vh_first && item.vh_first.tiempo > 0 && item.vh_first.tiempo < 86400) {
                        const minutes = Math.round(item.vh_first.tiempo / 60);
                        const secondMinutes = item.vh_second?.tiempo && item.vh_second.tiempo < 86400 ? Math.round(item.vh_second.tiempo / 60) : 0;
                        const line = item.linea || "";
                        if (seenLines.has(line)) continue;
                        seenLines.add(line);
                        results.push({
                            minutes: [minutes, secondMinutes],
                            destiny: item.vh_first.direccion || "",
                            line,
                        });
                    }
                }
            } catch (e) {
                logger.error(e as Error, "kbus: fetchStopTimes failed for node %s", nodeId);
            }
        }

        // When the API returns the line number as the destination, derive from line description
        for (const item of results) {
            if (!item.destiny || item.destiny === item.line) {
                const cached = lineDestinyCache.get(item.line);
                if (cached) {
                    item.destiny = cached;
                } else {
                    try {
                        const [row] = await db.select({ description: lines.description })
                            .from(lines).where(eq(lines.code, item.line)).limit(1);
                        if (row?.description) {
                            const parts = row.description.split(/\s*-\s*/).filter(Boolean);
                            const dest = parts[parts.length - 1]?.trim() || row.description;
                            lineDestinyCache.set(item.line, dest);
                            item.destiny = dest;
                        }
                    } catch {}
                }
            }
        }

        // Fallback to GTFS static schedule when live API returned nothing
        if (results.length === 0) {
            const gtfsResults = await computeGtfsTimesKbus(stopCode);
            if (gtfsResults.length > 0) {
                logger.info({ stopCode, count: gtfsResults.length }, "kbus: using GTFS schedule fallback");
                for (const item of gtfsResults) {
                    const cached = lineDestinyCache.get(item.line);
                    if (cached) {
                        item.destiny = cached;
                    } else {
                        try {
                            const [row] = await db.select({ description: lines.description })
                                .from(lines).where(eq(lines.code, item.line)).limit(1);
                            if (row?.description) {
                                const parts = row.description.split(/\s*-\s*/).filter(Boolean);
                                const dest = parts[parts.length - 1]?.trim() || row.description;
                                lineDestinyCache.set(item.line, dest);
                                item.destiny = dest;
                            }
                        } catch {}
                    }
                }
                return gtfsResults;
            }
        }
        return results;
    }

    async syncVehiclePositions(): Promise<void> {
        const xml = await fetchXml(SIRI_VEHICLES);
        if (!xml) return;
        try {
            const data = parser.parse(xml) as any;
            const activities = data?.Siri?.ServiceDelivery?.VehicleMonitoringDelivery?.VehicleActivity ?? [];
            const positions: ProviderVehiclePosition[] = activities.map((a: any) => {
                const journey = a.MonitoredVehicleJourney ?? {};
                const location = journey.VehicleLocation ?? {};
                const call = journey.MonitoredCall ?? {};
                const journeyRef = (journey.VehicleJourneyRef as string) ?? "";
                const lineCode = journeyRef.startsWith("trp_") ? journeyRef.split("_")[1] ?? "" : (journey.LineRef ?? "");
                return {
                    vehicleRef: (journey.VehicleRef as string) ?? "",
                    lineCode,
                    journeyRef,
                    longitude: location.Longitude ?? "",
                    latitude: location.Latitude ?? "",
                    stopPointRef: call.StopPointRef ?? null,
                    recordedAt: (a.RecordedAtTime as string) ?? "",
                    company: COMPANY,
                };
            }).filter((v: ProviderVehiclePosition) => v.latitude && v.longitude);

            if (positions.length) {
                await db.insert(vehiclePositions).values(
                    positions.map((p: ProviderVehiclePosition) => ({
                        vehicleRef: p.vehicleRef,
                        lineCode: p.lineCode,
                        journeyRef: p.journeyRef,
                        longitude: p.longitude,
                        latitude: p.latitude,
                        stopPointRef: p.stopPointRef,
                        recordedAt: p.recordedAt,
                        company: p.company,
                    }))
                );
            }
            logger.info({ count: positions.length }, "kbus: vehicle positions synced");
        } catch (e) {
            logger.error(e, "kbus: vehicle positions parse failed");
        }
    }

    async syncAlerts(): Promise<void> {
        const xml = await fetchXml(SIRI_ALERTS);
        if (!xml) return;
        try {
            const data = parser.parse(xml) as any;
            const situations = data?.Siri?.ServiceDelivery?.SituationExchangeDelivery?.Situations?.PtSituationElement ?? [];
            const alerts: ProviderAlert[] = situations.map((s: any) => {
                const validity = s.ValidityPeriod ?? {};
                const affects = s.Affects ?? {};
                const journeys = affects.VehicleJourneys?.AffectedVehicleJourney ?? [];
                const lines2 = (Array.isArray(journeys) ? journeys : [journeys]).map((j: any) => {
                    const ref = j.LineRef ?? "";
                    return String(ref);
                }).filter(Boolean);
                const summaries = s.Summary ?? [];
                const descriptions = s.Description ?? [];
                const sumArr = Array.isArray(summaries) ? summaries : [summaries];
                const descArr = Array.isArray(descriptions) ? descriptions : [descriptions];
                return {
                    startTime: validity.StartTime ?? "",
                    endTime: validity.EndTime ?? "",
                    summaryEs: sumArr.find((sm: any) => sm["@_xml:lang"] === "es")?.["#text"] ?? "",
                    summaryEu: sumArr.find((sm: any) => sm["@_xml:lang"] === "eu")?.["#text"] ?? "",
                    descriptionEs: descArr.find((d: any) => d["@_xml:lang"] === "es")?.["#text"] ?? "",
                    descriptionEu: descArr.find((d: any) => d["@_xml:lang"] === "eu")?.["#text"] ?? "",
                    affectedLines: lines2,
                    company: COMPANY,
                };
            });

            logger.info({ count: alerts.length }, "kbus: alerts synced");
        } catch (e) {
            logger.error(e, "kbus: alerts parse failed");
        }
    }

    async syncTripUpdates(): Promise<void> {
        // kbus does not provide GTFS-RT trip updates
    }
}

export const kbusProvider = new KbusProvider();
