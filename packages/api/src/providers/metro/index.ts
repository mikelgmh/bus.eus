import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { logger } from "../../lib/logger";
import AdmZip from "adm-zip";
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const COMPANY = "metro";
const GTFS_URL = "https://cms.metrobilbao.eus/es/get/open_data/horarios/es";
const STATIONS_JSON = "https://cms.metrobilbao.eus/es/get/open_data/json/estaciones/es";
const HOME_API = "https://api.metrobilbao.eus/metro_page/es/inicio";
const REAL_TIME_API = "https://api.metrobilbao.eus/metro/real-time";
const FETCH_TIMEOUT = 120_000;

function detectDelimiter(header: string): string {
    const semicolons = (header.match(/;/g) || []).length;
    const commas = (header.match(/,/g) || []).length;
    return semicolons >= commas ? ";" : ",";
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

async function downloadGtfs(): Promise<string> {
    const tmpDir = join(tmpdir(), "metro-gtfs");
    if (existsSync(tmpDir)) {
        const existing = readCsv(join(tmpDir, "routes.txt"));
        if (existing.length > 0) return tmpDir;
    }
    const res = await fetch(GTFS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
    const buf = Buffer.from(await res.arrayBuffer());
    if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });
    const zipPath = join(tmpDir, "metro.zip");
    writeFileSync(zipPath, buf);
    new AdmZip(zipPath).extractAllTo(tmpDir, true);
    return tmpDir;
}

// Station codes from API home page or stations JSON
let stationCodes: Map<string, { name: string }> = new Map();

async function loadStationCodes(): Promise<void> {
    if (stationCodes.size > 0) return;
    try {
        const res = await fetch(HOME_API, {
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(15000),
        });
        if (res.ok) {
            const data = await res.json() as any;
            const stations = data?.configuration?.stations ?? {};
            for (const [code, info] of Object.entries(stations)) {
                stationCodes.set(code, { name: (info as any).name });
            }
        }
        logger.info({ count: stationCodes.size }, "metro: loaded station codes from API");
    } catch (e) {
        logger.warn(e, "metro: failed to load station codes from API, trying stations JSON");
    }
    // Fallback: load from stations JSON
    if (stationCodes.size === 0) {
        try {
            const res2 = await fetch(STATIONS_JSON, { signal: AbortSignal.timeout(15000) });
            if (res2.ok) {
                const data = await res2.json() as any;
                for (const s of (data?.data ?? [])) {
                    if (s.stop_code && s.stop_name) {
                        stationCodes.set(s.stop_code, { name: s.stop_name });
                    }
                }
            }
        } catch (e2) {
            logger.error(e2, "metro: failed to load stations JSON");
        }
    }
}

class MetroProvider implements TransportProvider {
    id = COMPANY;
    name = "Metro Bilbao";

    async syncLines(): Promise<void> {
        try {
            await loadStationCodes();
            const dir = await downloadGtfs();
            const routes = readCsv(join(dir, "routes.txt"));

            await db.insert(operators).values({ code: COMPANY, name: "Metro Bilbao", company: COMPANY }).onConflictDoNothing();

            // The GTFS has a single route "MB", but real lines are L1, L2, etc.
            // We create a single "Metro" line for now — individual stops get linked via line-stops
            const seen = new Set<string>();
            for (const r of routes) {
                const routeCode = r.route_short_name || r.route_id || "MB";
                if (!routeCode || seen.has(routeCode)) continue;
                seen.add(routeCode);
                await db.insert(lines).values({
                    code: routeCode,
                    description: r.route_long_name || "Metro Bilbao",
                    operatorCode: COMPANY,
                    company: COMPANY,
                }).onConflictDoUpdate({
                    target: lines.code,
                    set: { description: r.route_long_name || "Metro Bilbao", operatorCode: COMPANY, company: COMPANY },
                });
            }
            logger.info({ count: routes.length }, "metro: lines synced");
        } catch (e) {
            logger.error(e, "metro: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        try {
            await loadStationCodes();
            // Use stations JSON as primary source (has stop_code)
            const res = await fetch(STATIONS_JSON, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json() as any;
            const stations = data?.data ?? [];

            let inserted = 0;
            for (const s of stations) {
                const code = s.stop_code as string;
                if (!code) continue;
                // Only use stations (location_type=1) and platforms (location_type=0)
                const locType = parseInt(s.location_type || "0");
                if (locType > 1) continue;

                try {
                    await db.insert(stops).values({
                        code,
                        name: s.stop_name || "Estación " + code,
                        municipality: null,
                        latitude: s.stop_lat || null,
                        longitude: s.stop_lon || null,
                        company: COMPANY,
                    }).onConflictDoUpdate({
                        target: stops.code,
                        set: { name: s.stop_name || "Estación " + code, latitude: s.stop_lat || null, longitude: s.stop_lon || null, company: COMPANY },
                    });
                    inserted++;
                } catch (e) { logger.error(e, "metro: stop %s", code); }
            }

            // Also sync line-stops from GTFS
            const dir = await downloadGtfs();
            const tripsData = readCsv(join(dir, "trips.txt"));
            const stopTimesData = readCsv(join(dir, "stop_times.txt"));
            const stopsData = readCsv(join(dir, "stops.txt"));

            // Build GTFS stop_id → stop_code mapping
            const gtfsIdToCode = new Map<string, string>();
            for (const s of stations) {
                const sid = s.stop_id as string;
                const scode = s.stop_code as string;
                if (sid && scode) gtfsIdToCode.set(sid, scode);
            }

            // Group trips by shape_id to figure out lines
            // shape_id patterns like "KAB_BSR" tell us the route segment
            const shapeToDestinations = new Map<string, Set<string>>();
            for (const t of tripsData) {
                const shapeId = t.shape_id || "";
                const headsign = t.trip_headsign || "";
                if (!shapeToDestinations.has(shapeId)) shapeToDestinations.set(shapeId, new Set());
                shapeToDestinations.get(shapeId)!.add(headsign);
            }

            // Build line code from shape_id → use the shorter code as line
            const shapeToLine = new Map<string, string>();
            for (const shapeId of shapeToDestinations.keys()) {
                // shapeId like "KAB_BSR" → extract terminals
                const parts = shapeId.split("_");
                if (parts.length >= 2) {
                    shapeToLine.set(shapeId, `MB-${parts[0]}-${parts[1]}`);
                } else {
                    shapeToLine.set(shapeId, shapeId);
                }
            }

            // Insert these as line records
            for (const [shapeId, lineCode] of shapeToLine) {
                const dests = shapeToDestinations.get(shapeId)!;
                const desc = Array.from(dests).join(" / ");
                await db.insert(lines).values({
                    code: lineCode,
                    description: desc || lineCode,
                    operatorCode: COMPANY,
                    company: COMPANY,
                }).onConflictDoUpdate({
                    target: lines.code,
                    set: { description: desc || lineCode, operatorCode: COMPANY, company: COMPANY },
                });
            }

            // Build line-stops for each shape_id
            const tripShapeMap = new Map<string, string>(); // trip_id → shape_id
            for (const t of tripsData) {
                tripShapeMap.set(t.trip_id, t.shape_id || "");
            }

            const lineStopOrder = new Map<string, Array<{ stopCode: string; order: number; direction: string }>>();
            for (const st of stopTimesData) {
                const shapeId = tripShapeMap.get(st.trip_id);
                if (!shapeId) continue;
                const lineCode = shapeToLine.get(shapeId);
                if (!lineCode) continue;
                const stopCode = gtfsIdToCode.get(st.stop_id) || st.stop_id;
                const dirId = parseInt(st.stop_sequence || "0") > 0 ? "ida" : "vuelta";
                if (!lineStopOrder.has(lineCode)) lineStopOrder.set(lineCode, []);
                lineStopOrder.get(lineCode)!.push({ stopCode, order: parseInt(st.stop_sequence || "0"), direction: dirId });
            }

            const allLineStops: Array<{ lineCode: string; stopCode: string; orderIndex: number; direction: string }> = [];
            for (const [lineCode, _stops] of lineStopOrder) {
                const seen = new Set<string>();
                for (const s of _stops) {
                    const key = `${s.stopCode}:${s.direction}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    allLineStops.push({ lineCode, stopCode: s.stopCode, orderIndex: s.order, direction: s.direction });
                }
            }

            if (allLineStops.length) {
                await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);
                for (let i = 0; i < allLineStops.length; i += 500) {
                    await db.insert(lineStops).values(allLineStops.slice(i, i + 500));
                }
            }
            logger.info({ stops: inserted, lineStops: allLineStops.length }, "metro: stops and line-stops synced");

            rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            logger.error(e, "metro: stops sync failed");
        }
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        await loadStationCodes();
        if (!stationCodes.has(stopCode)) return [];

        // Find possible destinations from GTFS trips
        try {
            const dir = await downloadGtfs();
            const tripsData = readCsv(join(dir, "trips.txt"));
            const stopTimesData = readCsv(join(dir, "stop_times.txt"));
            const stopsData = readCsv(join(dir, "stops.txt"));

            // Get stations JSON for ID→code mapping
            const res = await fetch(STATIONS_JSON, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
            const stationsData = await res.json() as any;
            const idToCode = new Map<string, string>();
            for (const s of (stationsData?.data ?? [])) {
                if (s.stop_id && s.stop_code) idToCode.set(s.stop_id, s.stop_code);
                // Also reverse: stop_code → stop_id
            }
            const codeToId = new Map<string, string>();
            for (const s of (stationsData?.data ?? [])) {
                if (s.stop_code && s.stop_id) codeToId.set(s.stop_code, s.stop_id);
            }

            const stopGtfsId = codeToId.get(stopCode);
            if (!stopGtfsId) {
                rmSync(dir, { recursive: true, force: true });
                return [];
            }

            // Find all trips that stop at this station
            const tripIdsAtStop = new Set<string>();
            for (const st of stopTimesData) {
                if (st.stop_id === stopGtfsId) tripIdsAtStop.add(st.trip_id);
            }

            // Extract unique destinations (trip_headsign) from these trips
            const destinations = new Set<string>();
            const destinationCodes = new Map<string, Set<string>>(); // headsign → set of station codes
            for (const t of tripsData) {
                if (tripIdsAtStop.has(t.trip_id)) {
                    const headsign = t.trip_headsign || "";
                    destinations.add(headsign);
                    // Find the last stop of this trip to get the destination station code
                }
            }

            // Find destination station codes for each headsign
            // The destination station name in headsign maps to station codes
            const headsignToCode = new Map<string, string>();
            for (const [code, info] of stationCodes) {
                const name = info.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                for (const dest of destinations) {
                    const d = dest.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                    if (d.includes(name) || name.includes(d)) {
                        headsignToCode.set(dest, code);
                    }
                }
            }

            // Query real-time API for each destination
            const results: ProviderStopTime[] = [];
            const seenLines = new Set<string>();

            for (const destHeadsign of destinations) {
                const toCode = headsignToCode.get(destHeadsign);
                if (!toCode || toCode === stopCode) continue;

                try {
                    const url = `${REAL_TIME_API}/${stopCode}/${toCode}`;
                    const rtRes = await fetch(url, {
                        headers: {
                            accept: "application/json",
                            "content-type": "application/json",
                        },
                        signal: AbortSignal.timeout(10000),
                    });
                    if (!rtRes.ok) continue;
                    const rtData = await rtRes.json() as any;
                    const trains = rtData?.trains ?? [];
                    const line = rtData?.trip?.line || "MB";

                    if (trains.length > 0) {
                        const mins = Math.round(trains[0].estimated);
                        const mins2 = trains.length > 1 ? Math.round(trains[1].estimated) : 0;
                        const key = line + ":" + destHeadsign;
                        if (!seenLines.has(key)) {
                            seenLines.add(key);
                            results.push({
                                minutes: [mins, mins2],
                                destiny: destHeadsign,
                                line: line || "MB",
                            });
                        }
                    }
                } catch (e) {
                    logger.warn({ stopCode, destHeadsign, err: (e as Error).message }, "metro: real-time fetch failed");
                }
            }

            rmSync(dir, { recursive: true, force: true });
            return results;
        } catch (e) {
            logger.warn(e, "metro: fetchStopTimes failed");
            return [];
        }
    }

    async syncVehiclePositions(): Promise<void> {
        // Metro Bilbao does not provide vehicle position data
    }

    async syncAlerts(): Promise<void> {
        // Alerts could be fetched from the avisos endpoint
    }

    async syncTripUpdates(): Promise<void> {
        // Not available
    }
}

export const metroProvider = new MetroProvider();