import type { TransportProvider, ProviderStopTime, ProviderVehiclePosition, ProviderAlert } from "../types";
import { XMLParser } from "fast-xml-parser";
import { db } from "../../db";
import { lines, operators, stops, lineStops, vehiclePositions } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { execSync } from "child_process";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const COMPANY = "kbus";
const FETCH_TIMEOUT = 120_000;

const SIRI_VEHICLES = "https://ctb-siri.s3.eu-south-2.amazonaws.com/kbus-vehicle-positions.xml";
const SIRI_ALERTS = "https://ctb-siri.s3.eu-south-2.amazonaws.com/kbus-service-alerts.xml";
const GTFS_ZIP = "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/kbus.zip";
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

// Mapping from GTFS stop name → kbus numeric node ID
let stopNameToNode: Map<string, string> | null = null;

// Exported for testing — resets the cached stop mapping
export function __resetStopMappingForTest() {
    stopNameToNode = null;
}

async function ensureStopMapping(): Promise<Map<string, string>> {
    if (stopNameToNode) return stopNameToNode;
    stopNameToNode = new Map();

    try {
        const res = await fetch(KBUS_PAGE_DATA, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json() as any;
        const edges = data?.result?.data?.lineas?.edges ?? [];

        for (const e of edges) {
            for (const ruta of (e.node?.rutas ?? [])) {
                for (const p of (ruta.paradas ?? [])) {
                    // Map by name (normalized)
                    const name = (p.nombre as string).trim().toLowerCase();
                    stopNameToNode.set(name, p.label as string);
                }
            }
        }
        logger.info({ stops: stopNameToNode.size }, "kbus: loaded stop mapping");
    } catch (e) {
        logger.error(e as Error, "kbus: failed to load stop mapping");
    }

    return stopNameToNode;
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

async function downloadAndParseGtfs() {
    const tmpDir = join(tmpdir(), "kbus-gtfs");

    if (existsSync(tmpDir)) {
        const existing = readCsv(join(tmpDir, "routes.txt"));
        if (existing.length > 0) return tmpDir;
    }

    const res = await fetch(GTFS_ZIP, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
    const buf = Buffer.from(await res.arrayBuffer());
    if (!existsSync(tmpDir)) execSync(`mkdir -p "${tmpDir}"`);
    const zipPath = join(tmpDir, "kbus.zip");
    writeFileSync(zipPath, buf);
    execSync(`unzip -o "${zipPath}" -d "${tmpDir}" 2>/dev/null`);

    return tmpDir;
}

class KbusProvider implements TransportProvider {
    id = COMPANY;
    name = "Kbus";

    async syncLines(): Promise<void> {
        try {
            const dir = await downloadAndParseGtfs();
            const routes = readCsv(join(dir, "routes.txt"));

            if (!routes.length) { logger.warn("kbus: no routes found in GTFS"); return; }

            await db.insert(operators).values({ code: COMPANY, name: "Kbus", company: COMPANY }).onConflictDoNothing();

            for (const r of routes) {
                const routeCode = r.route_short_name || r.route_id;
                if (!routeCode) continue;
                await db.insert(lines).values({
                    code: routeCode,
                    description: r.route_long_name || routeCode,
                    operatorCode: COMPANY,
                    company: COMPANY,
                }).onConflictDoUpdate({
                    target: lines.code,
                    set: { description: r.route_long_name || routeCode, operatorCode: COMPANY, company: COMPANY },
                });
            }
            logger.info({ count: routes.length }, "kbus: lines synced");
        } catch (e) {
            logger.error(e, "kbus: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        try {
            const dir = await downloadAndParseGtfs();
            const stopsData = readCsv(join(dir, "stops.txt"));

            let inserted = 0;
            for (const s of stopsData) {
                const code = s.stop_code || s.stop_id;
                if (!code) continue;
                try {
                    await db.insert(stops).values({
                        code,
                        name: s.stop_name || "Parada " + code,
                        municipality: null,
                        latitude: s.stop_lat || null,
                        longitude: s.stop_lon || null,
                        company: COMPANY,
                    }).onConflictDoUpdate({
                        target: stops.code,
                        set: { name: s.stop_name || "Parada " + code, latitude: s.stop_lat || null, longitude: s.stop_lon || null, company: COMPANY },
                    });
                    inserted++;
                } catch (e) { logger.error(e, "kbus: stop %s", code); }
            }
            logger.info({ total: stopsData.length, inserted }, "kbus: stops synced");

            // Sync line-stops from trips + stop_times
            const tripsData = readCsv(join(dir, "trips.txt"));
            const stopTimesData = readCsv(join(dir, "stop_times.txt"));

            const routeToLine = new Map<string, string>();
            const routes = readCsv(join(dir, "routes.txt"));
            for (const r of routes) {
                routeToLine.set(r.route_id, r.route_short_name || r.route_id);
            }

            const tripInfo = new Map<string, { lineCode: string }>();
            for (const t of tripsData) {
                const lineCode = routeToLine.get(t.route_id) || t.route_id;
                tripInfo.set(t.trip_id, { lineCode });
            }

            const lineStopOrder = new Map<string, Array<{ stopCode: string; order: number }>>();
            for (const st of stopTimesData) {
                const info = tripInfo.get(st.trip_id);
                if (!info) continue;
                const key = info.lineCode;
                if (!lineStopOrder.has(key)) lineStopOrder.set(key, []);
                lineStopOrder.get(key)!.push({ stopCode: st.stop_id, order: parseInt(st.stop_sequence || "0") });
            }

            const allLineStops: Array<{ lineCode: string; stopCode: string; orderIndex: number; direction: string }> = [];
            for (const [lineCode, _stops] of lineStopOrder) {
                _stops.sort((a, b) => a.order - b.order);
                const seen = new Set<string>();
                for (const s of _stops) {
                    if (seen.has(s.stopCode)) continue;
                    seen.add(s.stopCode);
                    allLineStops.push({ lineCode, stopCode: s.stopCode, orderIndex: s.order, direction: "ida" });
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

            execSync(`rm -rf "${dir}"`);
        } catch (e) {
            logger.error(e, "kbus: stops sync failed");
        }
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        const mapping = await ensureStopMapping();
        // Try to find the numeric node ID for this stop
        const name = stopCode.trim().toLowerCase();
        let nodeId = mapping.get(name);
        // Also try to find by matching the stop name from DB
        if (!nodeId) {
            try {
                const [stop] = await db.select({ name: stops.name }).from(stops).where(eq(stops.code, stopCode)).limit(1);
                if (stop?.name) {
                    const stopName = stop.name.trim().toLowerCase();
                    nodeId = mapping.get(stopName);
                }
            } catch {}
        }

        if (!nodeId) return [];

        try {
            const url = STOP_TIMES_API + nodeId;
            const res = await fetch(url, {
                headers: { accept: "application/json" },
                signal: AbortSignal.timeout(10000),
            });
            if (!res.ok) return [];
            const data = await res.json() as Array<{ linea: string; vh_first: { direccion: string; tiempo: number }; vh_second?: { direccion: string; tiempo: number } }>;
            if (!Array.isArray(data) || data.length === 0) return [];

            const results: ProviderStopTime[] = [];
            for (const item of data) {
                if (item.vh_first && item.vh_first.tiempo > 0 && item.vh_first.tiempo < 86400) {
                    const minutes = Math.round(item.vh_first.tiempo / 60);
                    const secondMinutes = item.vh_second?.tiempo && item.vh_second.tiempo < 86400 ? Math.round(item.vh_second.tiempo / 60) : 0;
                    results.push({
                        minutes: [minutes, secondMinutes],
                        destiny: item.vh_first.direccion || "",
                        line: item.linea || "",
                    });
                }
            }
            return results;
        } catch (e) {
            logger.error(e as Error, "kbus: fetchStopTimes failed for node %s", nodeId);
            return [];
        }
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
