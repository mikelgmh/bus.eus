import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { readFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import AdmZip from "adm-zip";

const COMPANY = "euskotren";
const GTFS_URL = "https://www.geo.euskadi.eus/cartografia/DatosDescarga/Transporte/Moveuskadi/Euskotren/google_transit.zip";
const GTFS_RT_TRIP_UPDATES = "https://gtfs.euskotren.eus/Euskotren_tripupdate.pb";
const FETCH_TIMEOUT = 120_000;

// Known line codes and their descriptions
const LINE_DESCRIPTIONS: Record<string, string> = {
    E1: "Bilbao - Donostia",
    E2: "Lasarte - Hendaia",
    E3: "Lezama - Kukullaga",
    E3a: "Lutxana - Sondika",
    E4: "Bilbao - Bermeo",
    FE: "Funicular",
    L3: "Matiko - Kukullaga",
    TR: "Bilbao Tranvía",
    TG1: "Abetxuko - Unibertsitatea",
    TG2: "Ibaiondo - Salburua",
};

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
    const delimiter = (rows[0].match(/;/g) || []).length >= (rows[0].match(/,/g) || []).length ? ";" : ",";
    const headers = parseCsvLine(rows[0], delimiter).map((h) => h.replace(/^"|"$/g, ""));
    return rows.slice(1).map((r) => {
        const vals = parseCsvLine(r, delimiter).map((v) => v.replace(/^"|"$/g, ""));
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
        return obj;
    });
}

async function downloadGtfs(): Promise<string | null> {
    const tmpDir = join(tmpdir(), "euskotren-gtfs");
    if (existsSync(tmpDir)) {
        const existing = readCsv(join(tmpDir, "routes.txt"));
        if (existing.length > 0) return tmpDir;
        rmSync(tmpDir, { recursive: true, force: true });
    }
    try {
        const res = await fetch(GTFS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
        if (!res.ok || !res.body) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        mkdirSync(tmpDir, { recursive: true });
        writeFileSync(join(tmpDir, "gtfs.zip"), buf);
        new AdmZip(join(tmpDir, "gtfs.zip")).extractAllTo(tmpDir, true);
        return tmpDir;
    } catch (e) {
        logger.warn(e, "euskotren: GTFS download failed");
        return null;
    }
}

/** Extract a clean stop code from namespaced GTFS stop_id.
 *  Handles trailing colon: "ES:Euskotren:Quay:1468_Plataforma_Q1:" → "1468" */
function stopIdToCode(stopId: string): string {
    const parts = stopId.split(":");
    let last = parts[parts.length - 1];
    // If last part is empty (trailing colon), use the previous part
    if (!last && parts.length > 1) last = parts[parts.length - 2];
    return last.split("_")[0];
}

/** Extract route short name from route_id */
function routeToLine(routeId: string, shortName: string): string {
    const name = (shortName || "").trim();
    if (name && name.length <= 5) return name;
    // Fallback: extract from route_id
    const match = routeId.match(/:(\d+):$/);
    if (match) return "L" + match[1];
    return "ET";
}

class EuskotrenProvider implements TransportProvider {
    id = COMPANY;
    name = "Euskotren";

    async syncLines(): Promise<void> {
        try {
            await db.insert(operators).values({ code: COMPANY, name: "Euskotren", company: COMPANY }).onConflictDoNothing();
            await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);
            await db.delete(lines).where(eq(lines.company, COMPANY));

            const dir = await downloadGtfs();
            if (!dir) { logger.warn("euskotren: no GTFS"); return; }

            const routes = readCsv(join(dir, "routes.txt"));
            const seen = new Set<string>();
            for (const r of routes) {
                const code = routeToLine(r.route_id, r.route_short_name || "");
                if (!code || seen.has(code)) continue;
                seen.add(code);
                await db.insert(lines).values({
                    code,
                    description: LINE_DESCRIPTIONS[code] || r.route_long_name || code,
                    operatorCode: COMPANY,
                    company: COMPANY,
                }).onConflictDoUpdate({
                    target: lines.code,
                    set: { description: LINE_DESCRIPTIONS[code] || r.route_long_name || code, operatorCode: COMPANY, company: COMPANY },
                });
            }
            logger.info({ lines: seen.size, codes: [...seen] }, "euskotren: lines synced");
            // Keep GTFS dir for syncStops — it will clean up
        } catch (e) {
            logger.error(e, "euskotren: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        try {
            const dir = await downloadGtfs();
            if (!dir) { logger.warn("euskotren: no GTFS"); return; }
            const stopsData = readCsv(join(dir, "stops.txt"));
            const tripsData = readCsv(join(dir, "trips.txt"));
            const stopTimesData = readCsv(join(dir, "stop_times.txt"));
            const routesData = readCsv(join(dir, "routes.txt"));

            // Build route → line mapping
            const routeToLineMap = new Map<string, string>();
            const seenLines = new Set<string>();
            for (const r of routesData) {
                const code = routeToLine(r.route_id, r.route_short_name || "");
                if (!code || seenLines.has(code)) continue;
                seenLines.add(code);
                routeToLineMap.set(r.route_id, code);
            }

            // Build trip → route mapping
            const tripRouteMap = new Map<string, string>();
            for (const t of tripsData) {
                tripRouteMap.set(t.trip_id, t.route_id);
            }

            // Insert stops (only station-type: location_type=1 or 0)
            const insertedIds = new Set<string>();
            let inserted = 0;
            for (const s of stopsData) {
                const locType = parseInt(s.location_type || "0");
                if (locType > 1) continue;
                const code = stopIdToCode(s.stop_id || "");
                if (!code || insertedIds.has(code)) continue;
                insertedIds.add(code);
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
                } catch (e) { logger.error(e, "euskotren: stop %s", code); }
            }
            logger.info({ inserted }, "euskotren: stops synced");

            // Sync line-stops
            await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);

            const lineStopOrder = new Map<string, Array<{ stopCode: string; order: number }>>();
            for (const st of stopTimesData) {
                const routeId = tripRouteMap.get(st.trip_id) || "";
                const lc = routeToLineMap.get(routeId);
                if (!lc) continue;
                const code = stopIdToCode(st.stop_id || "");
                if (!code) continue;
                if (!lineStopOrder.has(lc)) lineStopOrder.set(lc, []);
                lineStopOrder.get(lc)!.push({ stopCode: code, order: parseInt(st.stop_sequence || "0") });
            }

            let lsInserted = 0;
            for (const [lc, _stops] of lineStopOrder) {
                _stops.sort((a, b) => a.order - b.order);
                const seen = new Set<string>();
                for (let i = 0; i < _stops.length; i++) {
                    if (seen.has(_stops[i].stopCode)) continue;
                    seen.add(_stops[i].stopCode);
                    await db.insert(lineStops).values({
                        lineCode: lc,
                        stopCode: _stops[i].stopCode,
                        orderIndex: i,
                        direction: "ida",
                    }).onConflictDoNothing();
                    lsInserted++;
                }
            }
            logger.info({ lineStopsInserted: lsInserted }, "euskotren: line-stops synced");

            rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            logger.error(e, "euskotren: stops sync failed");
        }
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        // Try GTFS-RT trip updates (real-time)
        try {
            const res = await fetch(GTFS_RT_TRIP_UPDATES, {
                headers: {
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                    Accept: "application/x-protobuf,application/octet-stream",
                },
                signal: AbortSignal.timeout(10000),
            });
            if (res.ok) {
                // GTFS-RT protobuf parsing would go here
                // For now, fall through to fallback
            }
        } catch { /* GTFS-RT unavailable */ }

        // Static schedule fallback: compute next departures from GTFS stop_times
        try {
            const dir = await downloadGtfs();
            if (!dir) return [];
            const stopTimesData = readCsv(join(dir, "stop_times.txt"));
            const tripsData = readCsv(join(dir, "trips.txt"));
            const routesData = readCsv(join(dir, "routes.txt"));

            const routeToLineMap = new Map<string, string>();
            for (const r of routesData) {
                const code = routeToLine(r.route_id, r.route_short_name || "");
                if (code) routeToLineMap.set(r.route_id, code);
            }

            const tripLineMap = new Map<string, string>();
            for (const t of tripsData) {
                const lc = routeToLineMap.get(t.route_id || "");
                if (lc) tripLineMap.set(t.trip_id, lc);
            }

            const now = new Date();
            const currentSecs = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
            const today = now.toISOString().slice(0, 10);

            // Collect all departures for this stop code that happen today
            const departures: Array<{ line: string; arrivalSecs: number }> = [];
            for (const st of stopTimesData) {
                const code = stopIdToCode(st.stop_id || "");
                if (code !== stopCode) continue;
                const lc = tripLineMap.get(st.trip_id || "");
                if (!lc) continue;
                const arrival = st.arrival_time || "";
                const parts = arrival.split(":").map(Number);
                if (parts.length < 3) continue;
                let secs = parts[0] * 3600 + parts[1] * 60 + (parts[2] || 0);
                // Handle times past midnight (>= 24:00:00)
                if (secs >= 86400) secs -= 86400;
                departures.push({ line: lc, arrivalSecs: secs });
            }

            // Find next departure per line
            const perLine = new Map<string, number[]>();
            for (const d of departures) {
                let diff = d.arrivalSecs - currentSecs;
                if (diff < 0) diff += 86400; // next day
                if (!perLine.has(d.line)) perLine.set(d.line, []);
                perLine.get(d.line)!.push(diff);
            }

            const results: ProviderStopTime[] = [];
            for (const [lc, diffs] of perLine) {
                diffs.sort((a, b) => a - b);
                const mins1 = Math.round((diffs[0] || 0) / 60);
                const mins2 = diffs.length > 1 ? Math.round(diffs[1] / 60) : 0;
                results.push({
                    minutes: [Math.max(0, mins1), Math.max(0, mins2)],
                    destiny: LINE_DESCRIPTIONS[lc] || lc,
                    line: lc,
                });
            }

            rmSync(dir, { recursive: true, force: true });
            results.sort((a, b) => a.minutes[0] - b.minutes[0]);
            return results;
        } catch (e) {
            logger.warn(e, "euskotren: fetchStopTimes failed");
            return [];
        }
    }

    async syncVehiclePositions(): Promise<void> {}
    async syncAlerts(): Promise<void> {}
    async syncTripUpdates(): Promise<void> {}
}

export const euskotrenProvider = new EuskotrenProvider();