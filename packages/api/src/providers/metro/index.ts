import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql, and, notInArray, inArray } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { readFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import AdmZip from "adm-zip";

const COMPANY = "metro";
const GTFS_URL = "https://cms.metrobilbao.eus/es/get/open_data/horarios/es";
const REAL_TIME_API = "https://api.metrobilbao.eus/metro/real-time";
const LINE_API = "https://api.metrobilbao.eus/metro/line-with-issues";
const FETCH_TIMEOUT = 120_000;

const METRO_LINES = ["l1", "l2", "l3"];

/** Fetch stations across all lines+directions from the line API, returns code→{name, lat, lon} */
async function fetchAllStations(): Promise<Map<string, { name: string; lat: string; lon: string }>> {
    const stations = new Map<string, { name: string; lat: string; lon: string }>();

    for (const lineSlug of METRO_LINES) {
        for (const dir of [1, 0]) {
            try {
                const res = await fetch(`${LINE_API}/${lineSlug}/${dir}`, {
                    headers: { accept: "application/json" },
                    signal: AbortSignal.timeout(15000),
                });
                if (!res.ok) continue;
                const data = await res.json() as any;
                const segments = Object.values(data) as Array<{ stations: Array<{ code: string; name: string }> }>;
                for (const seg of segments) {
                    for (const st of (seg.stations ?? [])) {
                        const code = st.code as string;
                        const name = st.name as string;
                        if (code && !stations.has(code)) {
                            stations.set(code, { name, lat: "", lon: "" });
                        }
                    }
                }
            } catch { /* skip */ }
        }
    }
    return stations;
}

/** Load GTFS stops.txt and match coordinates to station names */
async function enrichWithCoords(stations: Map<string, { name: string; lat: string; lon: string }>): Promise<void> {
    try {
        const res = await fetch(GTFS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
        const buf = Buffer.from(await res.arrayBuffer());
        const tmpDir = join(tmpdir(), "metro-coords");
        if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });
        const zipPath = join(tmpDir, "metro.zip");
        writeFileSync(zipPath, buf);
        new AdmZip(zipPath).extractAllTo(tmpDir, true);

        const stopsData = readCsv(join(tmpDir, "stops.txt"));
        // Match by normalized station name
        for (const s of stopsData) {
            const name = (s.stop_name || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const lat = (s.stop_lat || "").trim();
            const lon = (s.stop_lon || "").trim();
            if (!lat || !lon) continue;
            for (const [, info] of stations) {
                const infoName = info.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                if (infoName === name || infoName.includes(name) || name.includes(infoName)) {
                    info.lat = lat;
                    info.lon = lon;
                    break;
                }
            }
        }
        rmSync(tmpDir, { recursive: true, force: true });
    } catch (e) {
        logger.warn(e, "metro: could not load GTFS coordinates");
    }
}

/** Build ordered list of stations for a given line+direction from the line API */
async function getLineStations(lineSlug: string, dir: number): Promise<Array<{ code: string; name: string }>> {
    try {
        const res = await fetch(`${LINE_API}/${lineSlug}/${dir}`, {
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return [];
        const data = await res.json() as any;
        const segments = Object.values(data) as Array<{ stations: Array<{ code: string; name: string; weight: number }> }>;
        // Sort segments by first station's weight.
        // For direction 1 (ida) weights increase along the route → sort ascending.
        // For direction 0 (vuelta) weights decrease → sort descending.
        const sorted = segments.sort((a, b) => {
            const wA = a.stations?.[0]?.weight ?? 0;
            const wB = b.stations?.[0]?.weight ?? 0;
            return dir === 1 ? wA - wB : wB - wA;
        });
        const result: Array<{ code: string; name: string }> = [];
        const seen = new Set<string>();
        for (const seg of sorted) {
            for (const st of (seg.stations ?? [])) {
                if (!st.code || seen.has(st.code)) continue;
                seen.add(st.code);
                result.push({ code: st.code, name: st.name || "" });
            }
        }
        return result;
    } catch {
        return [];
    }
}

class MetroProvider implements TransportProvider {
    id = COMPANY;
    name = "Metro Bilbao";
    color = "#0077b6";
    url = "metrobilbao.eus";

    async syncLines(): Promise<void> {
        try {
            await db.insert(operators).values({ code: COMPANY, name: "Metro Bilbao", company: COMPANY }).onConflictDoNothing();

            const lineNames: Record<string, string> = {
                L1: "Línea 1: Etxebarri – Plentzia",
                L2: "Línea 2: Basauri – Kabiezes",
                L3: "Línea 3: Matiko – Kukullaga",
            };
            const synced = Object.keys(lineNames);
            for (const [code, desc] of Object.entries(lineNames)) {
                await db.insert(lines).values({ code, description: desc, operatorCode: COMPANY, company: COMPANY })
                    .onConflictDoUpdate({ target: lines.code, set: { description: desc, operatorCode: COMPANY, company: COMPANY } });
            }
            // Remove lines that no longer exist (preserving custom overrides of surviving lines)
            const staleLines = await db.select({ code: lines.code }).from(lines)
                .where(and(eq(lines.company, COMPANY), notInArray(lines.code, synced)));
            if (staleLines.length) {
                await db.delete(lineStops).where(inArray(lineStops.lineCode, staleLines.map((s) => s.code)));
                await db.delete(lines).where(and(eq(lines.company, COMPANY), notInArray(lines.code, synced)));
            }
            logger.info({ lines: synced.length }, "metro: lines synced");
        } catch (e) {
            logger.error(e, "metro: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        try {
            // 1. Get all stations from the line API (includes names)
            const allStations = await fetchAllStations();
            if (allStations.size === 0) { logger.warn("metro: no stations from API"); return; }

            // 2. Enrich with coordinates from GTFS
            await enrichWithCoords(allStations);

            // 3. Insert stops
            let inserted = 0;
            for (const [code, info] of allStations) {
                try {
                    await db.insert(stops).values({
                        code,
                        name: info.name || code,
                        municipality: null,
                        latitude: info.lat || null,
                        longitude: info.lon || null,
                        company: COMPANY,
                    }).onConflictDoUpdate({
                        target: stops.code,
                        set: { name: info.name || code, latitude: info.lat || null, longitude: info.lon || null, company: COMPANY },
                    });
                    inserted++;
                } catch (e) { logger.error(e, "metro: stop %s", code); }
            }
            logger.info({ inserted, fromApi: allStations.size }, "metro: stops synced");

            // 4. Sync line-stops from the line API
            await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);

            let lineStopsInserted = 0;
            for (const lineSlug of METRO_LINES) {
                for (const dir of [1, 0]) {
                    const stList = await getLineStations(lineSlug, dir);
                    const direction = dir === 1 ? "ida" : "vuelta";
                    for (let i = 0; i < stList.length; i++) {
                        await db.insert(lineStops).values({
                            lineCode: lineSlug.toUpperCase(),
                            stopCode: stList[i].code,
                            orderIndex: i,
                            direction,
                        }).onConflictDoNothing();
                        lineStopsInserted++;
                    }
                }
            }
            logger.info({ lineStopsInserted }, "metro: line-stops synced");

            // Remove stops that no longer exist in the source
            const syncedStopCodes = [...allStations.keys()];
            const keep = new Set(syncedStopCodes);
            const refs = await db.select({ code: lineStops.stopCode }).from(lineStops);
            for (const r of refs) keep.add(r.code);
            await db.delete(stops).where(and(eq(stops.company, COMPANY), notInArray(stops.code, [...keep])));

            // 5. Generate route geometries from GTFS shapes
            await this.saveRouteGeometries();
        } catch (e) {
            logger.error(e, "metro: stops sync failed");
        }
    }

    async saveRouteGeometries(): Promise<void> {
        try {
            // Download GTFS and parse shapes
            const res = await fetch(GTFS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
            const buf = Buffer.from(await res.arrayBuffer());
            const tmpDir = join(tmpdir(), "metro-routes");
            if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });
            const zipPath = join(tmpDir, "metro.zip");
            writeFileSync(zipPath, buf);
            new AdmZip(zipPath).extractAllTo(tmpDir, true);

            // Read shapes and index by shape_id
            const shapesData = readCsv(join(tmpDir, "shapes.txt"));
            const shapePoints = new Map<string, Array<[number, number]>>();
            for (const s of shapesData) {
                const sid = s.shape_id || "";
                if (!shapePoints.has(sid)) shapePoints.set(sid, []);
                const lat = parseFloat(s.shape_pt_lat);
                const lon = parseFloat(s.shape_pt_lon);
                if (!isNaN(lat) && !isNaN(lon)) {
                    shapePoints.get(sid)!.push([lat, lon]);
                }
            }
            // Sort points by sequence
            for (const pts of shapePoints.values()) {
                // They should already be in sequence order from CSV
            }

            // Build shape_id → {from, to} mapping from shape_id pattern (FROM_TO)
            const shapeEndpoints = new Map<string, { from: string; to: string }>();
            for (const sid of shapePoints.keys()) {
                const parts = sid.split("_");
                if (parts.length >= 2) {
                    shapeEndpoints.set(sid, { from: parts[0], to: parts[parts.length - 1] });
                }
            }

            // Read trips to map shape_id to headsign/direction
            const tripsData = readCsv(join(tmpDir, "trips.txt"));

            // For each Metro line, build route by concatenating shapes between consecutive stations
            const routes: Record<string, { routeIda?: [number, number][]; routeVuelta?: [number, number][] }> = {};

            for (const lineSlug of METRO_LINES) {
                for (const dir of [1, 0]) {
                    const stList = await getLineStations(lineSlug, dir);
                    if (stList.length < 2) continue;
                    const dirKey = dir === 1 ? "ida" : "vuelta";
                    const routeKey = lineSlug.toUpperCase();

                    if (!routes[routeKey]) routes[routeKey] = {};

                    // Build route by finding shapes between consecutive stations
                    const merged: [number, number][] = [];
                    for (let i = 0; i < stList.length - 1; i++) {
                        const fromCode = stList[i].code;
                        const toCode = stList[i + 1].code;
                        // Try both directions (FROM_TO and TO_FROM)
                        let shapeId = `${fromCode}_${toCode}`;
                        let pts = shapePoints.get(shapeId);
                        if (!pts) {
                            shapeId = `${toCode}_${fromCode}`;
                            pts = shapePoints.get(shapeId);
                            if (pts) pts = [...pts].reverse();
                        }
                        if (pts) {
                            // Add all points, skip first if we already have points (avoid duplicate)
                            if (merged.length > 0 && pts.length > 0) {
                                // Check if last merged point is same as first of this segment
                                const last = merged[merged.length - 1];
                                const first = pts[0];
                                if (Math.abs(last[0] - first[0]) < 0.0001 && Math.abs(last[1] - first[1]) < 0.0001) {
                                    merged.push(...pts.slice(1));
                                } else {
                                    merged.push(...pts);
                                }
                            } else {
                                merged.push(...pts);
                            }
                        }
                    }

                    if (merged.length > 0) {
                        if (dirKey === "ida") routes[routeKey].routeIda = merged;
                        else routes[routeKey].routeVuelta = merged;
                    }
                }
            }

            // Save to routes-metro directory
            const routesDir = join(process.cwd(), "src", "data", "routes-metro");
            mkdirSync(routesDir, { recursive: true });
            writeFileSync(join(routesDir, "all.json"), JSON.stringify(routes));
            logger.info({ lines: Object.keys(routes).length }, "metro: route geometries saved");

            rmSync(tmpDir, { recursive: true, force: true });
        } catch (e) {
            logger.warn(e, "metro: failed to generate route geometries");
        }
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        const linesForStop: Array<{ line: string; destCode: string; destName: string }> = [];

        for (const lineSlug of METRO_LINES) {
            for (const dir of [1, 0]) {
                const stList = await getLineStations(lineSlug, dir);
                const idx = stList.findIndex((s) => s.code === stopCode);
                if (idx === -1) continue;
                const dest = stList[stList.length - 1];
                const line = lineSlug.toUpperCase();
                linesForStop.push({ line, destCode: dest.code, destName: dest.name || dest.code });
            }
        }

        const results: ProviderStopTime[] = [];
        const seenKeys = new Set<string>();

        for (const info of linesForStop) {
            try {
                const res = await fetch(`${REAL_TIME_API}/${stopCode}/${info.destCode}`, {
                    headers: { accept: "application/json", "content-type": "application/json" },
                    signal: AbortSignal.timeout(10000),
                });
                if (!res.ok) continue;
                const rtData = await res.json() as any;
                const trains = rtData?.trains ?? [];
                if (trains.length > 0) {
                    const key = `${info.line}:${info.destCode}`;
                    if (!seenKeys.has(key)) {
                        seenKeys.add(key);
                        results.push({
                            minutes: [Math.round(trains[0].estimated), trains.length > 1 ? Math.round(trains[1].estimated) : 0],
                            destiny: info.destName,
                            line: info.line,
                        });
                    }
                }
            } catch { /* skip */ }
        }

        return results;
    }

    async syncVehiclePositions(): Promise<void> {}
    async syncAlerts(): Promise<void> {}
    async syncTripUpdates(): Promise<void> {}
}

function readCsv(path: string): Array<Record<string, string>> {
    if (!existsSync(path)) return [];
    const text = readFileSync(path, "utf8");
    const rows = text.split("\n").map((r) => r.trim()).filter(Boolean);
    if (rows.length < 2) return [];
    const delimiter = (rows[0].match(/;/g) || []).length >= (rows[0].match(/,/g) || []).length ? ";" : ",";
    const headers = parseCsvLine(rows[0], delimiter);
    return rows.slice(1).map((r) => {
        const vals = parseCsvLine(r, delimiter);
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
        return obj;
    });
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

export const metroProvider = new MetroProvider();