import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql, inArray } from "drizzle-orm";
import { logger } from "../../lib/logger";
import AdmZip from "adm-zip";
import { readFileSync, mkdirSync, writeFileSync, existsSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const COMPANY = "bilbobus";
const FETCH_TIMEOUT = 120_000;

async function fetchCsv(url: string): Promise<string> {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT), headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", Accept: "text/csv,application/json,*/*", Referer: "https://www.bilbao.eus/opendata/es/" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
}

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

async function downloadAndParseGtfs() {
    const zipUrl = "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/bilbobus.zip";
    const tmpDir = join(tmpdir(), "bilbobus-gtfs");

    if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(tmpDir, { recursive: true });

    const res = await fetch(zipUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
    const buf = Buffer.from(await res.arrayBuffer());
    const zipPath = join(tmpDir, "bilbobus.zip");
    writeFileSync(zipPath, buf);

    const zip = new AdmZip(zipPath);
    zip.extractAllTo(tmpDir, true);

    return tmpDir;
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

// Cache for the full stop-times CSV (refreshed periodically)
let cachedStopTimes: Array<{ lineCode: string; description: string; stopCode: string; stopName: string; minutes: number }> | null = null;
let lastFetchTime = 0;
const CSV_CACHE_TTL = 60_000; // refresh CSV every 60s

async function fetchStopTimesCsv(): Promise<typeof cachedStopTimes> {
    const now = Date.now();
    if (cachedStopTimes && now - lastFetchTime < CSV_CACHE_TTL) return cachedStopTimes;
    const url = "https://www.bilbao.eus/aytoonline/jsp/opendata/bilbobus/od_horarios.jsp?idioma=c&formato=csv&tipo=espera";
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", Accept: "text/csv,application/json,*/*", Referer: "https://www.bilbao.eus/opendata/es/" } });
        if (!res.ok) { logger.warn("Bilbobus: stop-times CSV returned %s", res.status); return null; }
        const csv = await res.text();
        const rows = csv.split("\n").map((r) => r.trim()).filter(Boolean);
        if (rows.length < 2) return null;
        const results: typeof cachedStopTimes = [];
        for (let i = 1; i < rows.length; i++) {
            const parts = rows[i].split(";");
            if (parts.length >= 5) {
                const lineCode = parts[0].trim();
                const description = parts[1].trim();
                const stopCode = parts[2].trim();
                const stopName = parts[3].trim();
                const minutes = parseInt(parts[4].trim(), 10);
                if (!isNaN(minutes)) results.push({ lineCode, description, stopCode, stopName, minutes });
            }
        }
        cachedStopTimes = results;
        lastFetchTime = now;
        logger.info({ rows: results.length }, "Bilbobus: stop-times CSV refreshed");
        return results;
    } catch (e) {
        logger.error(e, "Bilbobus: stop-times CSV fetch failed");
        return cachedStopTimes; // return stale cache on error
    }
}

/** @internal used in tests to reset the CSV cache between test runs */
export function _resetStopTimesCache() {
    cachedStopTimes = null;
    lastFetchTime = 0;
}

class BilbobusProvider implements TransportProvider {
    id = COMPANY;
    name = "Bilbobus";

    async syncLines(): Promise<void> {
        const csvUrl = "https://www.bilbao.eus/aytoonline/jsp/opendata/bilbobus/od_lineas.jsp";
        const allLines: Array<{ code: string; description: string }> = [];

        for (const tipo of ["diurnas", "nocturnas"]) {
            try {
                const csv = await fetchCsv(`${csvUrl}?idioma=c&formato=csv&tipo=${tipo}`);
                const rows = csv.split("\n").map((r) => r.trim()).filter(Boolean);
                for (let i = 1; i < rows.length; i++) {
                    const p = rows[i].split(";");
                    if (p.length >= 2 && p[0].trim()) allLines.push({ code: p[0].trim(), description: p.slice(1).join(";").trim() });
                }
            } catch (e) { logger.warn(e, "Bilbobus: %s fetch failed", tipo); }
        }

        if (!allLines.length) { logger.warn("Bilbobus: no lines received"); return; }

        await db.insert(operators).values({ code: COMPANY, name: "Bilbobus", company: COMPANY }).onConflictDoNothing();

        for (const l of allLines) {
            await db.insert(lines).values({ code: l.code, description: l.description, operatorCode: COMPANY, company: COMPANY })
                .onConflictDoUpdate({ target: lines.code, set: { description: l.description, operatorCode: COMPANY, company: COMPANY } });
        }
        logger.info({ count: allLines.length }, "Bilbobus: lines synced");
    }

    async syncStops(): Promise<void> {
        logger.info("Bilbobus: syncing stops from GTFS...");
        try {
            const dir = await downloadAndParseGtfs();
            const stopsData = readCsv(join(dir, "stops.txt"));

            // Build mapping from GTFS stop_id → public stop_code
            const stopIdToCode = new Map<string, string>();
            let stopsInserted = 0;
            for (const s of stopsData) {
                const code = s.stop_code || s.stop_id;
                if (s.stop_id) stopIdToCode.set(s.stop_id, code);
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
                    stopsInserted++;
                } catch (e) { logger.error(e, "Bilbobus: stop %s", code); }
            }
            logger.info({ total: stopsData.length, inserted: stopsInserted }, "Bilbobus: stops synced");

            // Sync line-stops from trips + stop_times
            logger.info("Bilbobus: syncing line-stops from GTFS...");
            const routesData = readCsv(join(dir, "routes.txt"));
            const tripsData = readCsv(join(dir, "trips.txt"));
            const stopTimesData = readCsv(join(dir, "stop_times.txt"));

            const routeToLine = new Map<string, string>();
            for (const r of routesData) {
                routeToLine.set(r.route_id, r.route_short_name || r.route_id);
            }

            const tripInfo = new Map<string, { lineCode: string; direction: string }>();
            for (const t of tripsData) {
                const lineCode = routeToLine.get(t.route_id) || t.route_id;
                const dir = t.direction_id === "0" ? "ida" : "vuelta";
                tripInfo.set(t.trip_id, { lineCode, direction: dir });
            }

            // Collect ordered stops per line+direction, using stop_code (not internal stop_id)
            const lineStopOrder = new Map<string, Array<{ stopCode: string; order: number; direction: string }>>();
            for (const st of stopTimesData) {
                const info = tripInfo.get(st.trip_id);
                if (!info) continue;
                const key = `${info.lineCode}:${info.direction}`;
                if (!lineStopOrder.has(key)) lineStopOrder.set(key, []);
                const arr = lineStopOrder.get(key)!;
                const publicCode = stopIdToCode.get(st.stop_id) || st.stop_id;
                arr.push({ stopCode: publicCode, order: parseInt(st.stop_sequence || "0"), direction: info.direction });
            }

            // Deduplicate and batch insert line-stops
            const allLineStops: Array<{ lineCode: string; stopCode: string; orderIndex: number; direction: string }> = [];
            for (const [key, _stops] of lineStopOrder) {
                const [lineCode, direction] = key.split(":");
                // Sort by order, then keep first occurrence of each stopCode (unique per direction)
                _stops.sort((a, b) => a.order - b.order);
                const seen = new Set<string>();
                for (const s of _stops) {
                    if (seen.has(s.stopCode)) continue;
                    seen.add(s.stopCode);
                    allLineStops.push({ lineCode, stopCode: s.stopCode, orderIndex: s.order, direction });
                }
            }
            // Ensure all referenced line codes exist in the lines table (syncLines may have failed)
            const lineCodes = new Set(allLineStops.map((ls) => ls.lineCode));
            const existingLines = await db.select({ code: lines.code }).from(lines)
                .where(inArray(lines.code, Array.from(lineCodes)));
            const existingCodes = new Set(existingLines.map((l) => l.code));
            const missingCodes = Array.from(lineCodes).filter((c) => !existingCodes.has(c));
            if (missingCodes.length) {
                const routeMap = new Map(routesData.map((r) => [r.route_short_name || r.route_id, r.route_long_name || r.route_short_name || r.route_id]));
                for (const code of missingCodes) {
                    await db.insert(lines).values({
                        code,
                        description: routeMap.get(code) || code,
                        company: COMPANY,
                    }).onConflictDoNothing();
                }
                logger.info({ count: missingCodes.length }, "Bilbobus: inserted missing lines from GTFS");
            }

            let lineStopsInserted = 0;
            if (allLineStops.length) {
                await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);
                for (let i = 0; i < allLineStops.length; i += 500) {
                    await db.insert(lineStops).values(allLineStops.slice(i, i + 500));
                    lineStopsInserted += Math.min(500, allLineStops.length - i);
                }
            }
            logger.info({ lineStopsInserted }, "Bilbobus: line-stops synced");

            // Build route geometries from shapes
            const shapesData = readCsv(join(dir, "shapes.txt"));
            const shapePoints = new Map<string, Array<{ lat: number; lon: number; seq: number }>>();
            for (const s of shapesData) {
                if (!s.shape_id) continue;
                if (!shapePoints.has(s.shape_id)) shapePoints.set(s.shape_id, []);
                shapePoints.get(s.shape_id)!.push({ lat: parseFloat(s.shape_pt_lat), lon: parseFloat(s.shape_pt_lon), seq: parseInt(s.shape_pt_sequence) });
            }
            for (const pts of shapePoints.values()) pts.sort((a, b) => a.seq - b.seq);
            const shapeToLine = new Map<string, { lineCode: string; direction: string }>();
            for (const t of tripsData) {
                if (t.shape_id) {
                    const lc = routeToLine.get(t.route_id) || t.route_id;
                    const dir = t.direction_id === "0" ? "ida" : "vuelta";
                    if (!shapeToLine.has(t.shape_id)) shapeToLine.set(t.shape_id, { lineCode: lc, direction: dir });
                }
            }
            const routeGeoms: Record<string, { routeIda?: [number, number][]; routeVuelta?: [number, number][] }> = {};
            for (const [shapeId, info] of shapeToLine) {
                const pts = shapePoints.get(shapeId);
                if (!pts || pts.length < 2) continue;
                const coords: [number, number][] = pts.map(p => [p.lat, p.lon]);
                if (!routeGeoms[info.lineCode]) routeGeoms[info.lineCode] = {};
                if (info.direction === "ida") routeGeoms[info.lineCode].routeIda = coords;
                else routeGeoms[info.lineCode].routeVuelta = coords;
            }
            const routesDir = join(process.cwd(), "src", "data", "routes-bilbobus");
            mkdirSync(routesDir, { recursive: true });
            writeFileSync(join(routesDir, "all.json"), JSON.stringify(routeGeoms));
            logger.info({ lines: Object.keys(routeGeoms).length }, "Bilbobus: route geometries saved");

            rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            logger.error(e, "bilbobus: stops sync failed");
        }
        // Pre-warm stop-times CSV cache so times are available immediately
        fetchStopTimesCsv().then((r) => {
            if (r) logger.info({ rows: r.length }, "Bilbobus: stop-times CSV pre-warmed");
        }).catch(() => {});
    }

    async syncVehiclePositions(): Promise<void> {
        // TODO
    }

    async syncAlerts(): Promise<void> {
        // TODO
    }

    async syncTripUpdates(): Promise<void> {
        // TODO
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        const data = await fetchStopTimesCsv();
        if (!data) return [];
        const results: ProviderStopTime[] = [];
        const seen = new Set<string>();
        for (const row of data) {
            if (row.stopCode !== stopCode) continue;
            const key = `${row.lineCode}:${row.description}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const destiny = row.description.split(" - ").pop()?.trim() || "";
            results.push({ minutes: [row.minutes, 0], destiny, line: row.lineCode });
        }
        return results;
    }
}

export const bilbobusProvider = new BilbobusProvider();

// Pre-warm stop-times CSV on module load
fetchStopTimesCsv().then((r) => {
    if (r) logger.info({ rows: r.length }, "Bilbobus: stop-times CSV pre-warmed on startup");
}).catch(() => {});
