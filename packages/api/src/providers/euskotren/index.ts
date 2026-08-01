import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql, and, notInArray } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { readFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import AdmZip from "adm-zip";
import { buildTimetable, computeServiceDayTypes, parseTimetableCsv, type Timetable } from "../../services/timetable";

const COMPANY = "euskotren";
const GTFS_RT_TRIP_UPDATES = "https://gtfs.euskotren.eus/Euskotren_tripupdate.pb";
const FETCH_TIMEOUT = 120_000;

const NAP_API_BASE = "https://nap.transportes.gob.es/api";
const NAP_FICHERO_ID = 1263; // Euskotren GTFS-ZIP ficheroId

// In-memory GTFS schedule built during syncStops, used as fallback in fetchStopTimes
let gtfsSchedule: Map<string, Array<{ lineCode: string; arrivalSeconds: number; tripId: string }>> | null = null;

// Full per-stop, per-line, per-day-type timetable (GTFS), used by the timetable endpoint
let euskotrenTimetable: Timetable | null = null;
let euskotrenTimetablePromise: Promise<void> | null = null;

/** Builds the full per-stop timetable from the cached/downloaded GTFS, on demand. */
function ensureEuskotrenTimetable(): Promise<void> {
    if (euskotrenTimetable) return Promise.resolve();
    if (!euskotrenTimetablePromise) {
        euskotrenTimetablePromise = (async () => {
            try {
                const dir = await downloadGtfs();
                if (!dir) return;
                const tripsData = readCsv(join(dir, "trips.txt"));
                const stopTimesData = readCsv(join(dir, "stop_times.txt"));
                const routesData = readCsv(join(dir, "routes.txt"));
                const routeToLineMap = new Map<string, string>();
                for (const r of routesData) {
                    const code = routeToLine(r.route_id, r.route_short_name || "");
                    if (code) routeToLineMap.set(r.route_id, code);
                }
                const calendarRows = parseTimetableCsv(readFileSync(join(dir, "calendar.txt"), "utf8"));
                const serviceDayTypes = computeServiceDayTypes(calendarRows, parseTimetableCsv(readFileSync(join(dir, "calendar_dates.txt"), "utf8")));
                euskotrenTimetable = buildTimetable({
                    trips: tripsData,
                    stopTimes: stopTimesData,
                    serviceDayTypes,
                    resolveStop: (stopId) => stopIdToCode(stopId) || null,
                    resolveLine: (routeId) => routeToLineMap.get(routeId) || null,
                });
                logger.info({ stops: euskotrenTimetable.size }, "euskotren: timetable built (lazy)");
            } catch (e) {
                logger.warn(e as Error, "euskotren: lazy timetable build failed");
            } finally {
                euskotrenTimetablePromise = null;
            }
        })();
    }
    return euskotrenTimetablePromise;
}

async function getNapDownloadUrl(): Promise<string | null> {
    const apiKey = process.env.NAP_API_KEY;
    if (!apiKey) {
        logger.warn("euskotren: NAP_API_KEY not set");
        return null;
    }
    try {
        const res = await fetch(`${NAP_API_BASE}/Fichero/downloadLink/${NAP_FICHERO_ID}`, {
            headers: { ApiKey: apiKey, accept: "application/json" },
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) {
            logger.warn({ status: res.status }, "euskotren: NAP API returned error");
            return null;
        }
        const url: string = await res.json();
        return url;
    } catch (e) {
        logger.warn(e, "euskotren: failed to get NAP download URL");
        return null;
    }
}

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

const GTFS_TMPDIR = join(tmpdir(), "euskotren-gtfs");
const LAST_SYNC_FILE = join(GTFS_TMPDIR, ".lastsync");
const ONE_DAY_MS = 86_400_000;

/** Returns true if the cached GTFS files are less than 24h old */
function hasFreshCache(): boolean {
    try {
        if (!existsSync(LAST_SYNC_FILE)) return false;
        const ts = parseInt(readFileSync(LAST_SYNC_FILE, "utf8").trim(), 10);
        if (isNaN(ts)) return false;
        return Date.now() - ts < ONE_DAY_MS;
    } catch {
        return false;
    }
}

async function downloadGtfs(): Promise<string | null> {
    const tmpDir = GTFS_TMPDIR;
    // Reuse cached files if still fresh
    if (hasFreshCache() && existsSync(join(tmpDir, "routes.txt"))) {
        return tmpDir;
    }
    try {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
        const url = await getNapDownloadUrl();
        if (!url) return null;
        const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
        if (!res.ok || !res.body) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        mkdirSync(tmpDir, { recursive: true });
        writeFileSync(join(tmpDir, "gtfs.zip"), buf);
        new AdmZip(join(tmpDir, "gtfs.zip")).extractAllTo(tmpDir, true);
        writeFileSync(LAST_SYNC_FILE, String(Date.now()));
        return tmpDir;
    } catch (e) {
        logger.warn(e, "euskotren: GTFS download failed");
        return null;
    }
}

/** Returns the cached GTFS directory without downloading, even if the cache is older than 24h. */
function getCachedGtfsDir(): string | null {
    const tmpDir = GTFS_TMPDIR;
    if (
        existsSync(join(tmpDir, "routes.txt")) &&
        existsSync(join(tmpDir, "stops.txt")) &&
        existsSync(join(tmpDir, "trips.txt")) &&
        existsSync(join(tmpDir, "stop_times.txt"))
    ) {
        return tmpDir;
    }
    return null;
}

/** Build the in-memory GTFS schedule from files in the given directory. */
function buildGtfsSchedule(dir: string): Map<string, Array<{ lineCode: string; arrivalSeconds: number; tripId: string }>> | null {
    try {
        const tripsData = readCsv(join(dir, "trips.txt"));
        const stopTimesData = readCsv(join(dir, "stop_times.txt"));
        const routesData = readCsv(join(dir, "routes.txt"));

        const routeToLineMap = new Map<string, string>();
        const seenLines = new Set<string>();
        for (const r of routesData) {
            const code = routeToLine(r.route_id, r.route_short_name || "");
            if (!code || seenLines.has(code)) continue;
            seenLines.add(code);
            routeToLineMap.set(r.route_id, code);
        }

        const tripRouteMap = new Map<string, string>();
        for (const t of tripsData) {
            tripRouteMap.set(t.trip_id, t.route_id);
        }

        const schedule = new Map<string, Array<{ lineCode: string; arrivalSeconds: number; tripId: string }>>();
        for (const st of stopTimesData) {
            const routeId = tripRouteMap.get(st.trip_id) || "";
            const lc = routeToLineMap.get(routeId);
            if (!lc) continue;
            const code = stopIdToCode(st.stop_id || "");
            if (!code) continue;
            const parts = (st.arrival_time || "00:00:00").split(":");
            let secs = parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + parseInt(parts[2]);
            if (secs >= 86400) secs -= 86400;
            if (!schedule.has(code)) schedule.set(code, []);
            schedule.get(code)!.push({ lineCode: lc, arrivalSeconds: secs, tripId: st.trip_id });
        }
        const totalEntries = Array.from(schedule.values()).reduce((a, b) => a + b.length, 0);
        logger.info({ stops: schedule.size, entries: totalEntries }, "euskotren: GTFS schedule loaded from cache");
        return schedule;
    } catch (e) {
        logger.warn(e, "euskotren: failed to build GTFS schedule from cache");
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
    color = "#00843d";
    url = "euskotren.eus";

    async syncLines(): Promise<void> {
        try {
            await db.insert(operators).values({ code: COMPANY, name: "Euskotren", company: COMPANY }).onConflictDoNothing();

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
            // Remove lines that no longer exist (preserving custom overrides of surviving lines)
            if (seen.size) {
                const staleLines = await db.select({ code: lines.code }).from(lines)
                    .where(and(eq(lines.company, COMPANY), notInArray(lines.code, [...seen])));
                if (staleLines.length) {
                    await db.delete(lineStops).where(inArray(lineStops.lineCode, staleLines.map((s) => s.code)));
                    await db.delete(lines).where(and(eq(lines.company, COMPANY), notInArray(lines.code, [...seen])));
                }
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

            // Remove stops that no longer exist in the current GTFS
            if (insertedIds.size) {
                const keep = new Set(insertedIds);
                const refs = await db.select({ code: lineStops.stopCode }).from(lineStops);
                for (const r of refs) keep.add(r.code);
                await db.delete(stops).where(and(eq(stops.company, COMPANY), notInArray(stops.code, [...keep])));
            }

            // Build in-memory schedule from stop_times for fetchStopTimes fallback
            gtfsSchedule = buildGtfsSchedule(dir);

            // Build full per-stop timetable (GTFS) for the timetable endpoint
            try {
                const calendarRows = parseTimetableCsv(readFileSync(join(dir, "calendar.txt"), "utf8"));
                const serviceDayTypes = computeServiceDayTypes(calendarRows, parseTimetableCsv(readFileSync(join(dir, "calendar_dates.txt"), "utf8")));
                euskotrenTimetable = buildTimetable({
                    trips: tripsData,
                    stopTimes: stopTimesData,
                    serviceDayTypes,
                    resolveStop: (stopId) => stopIdToCode(stopId) || null,
                    resolveLine: (routeId) => routeToLineMap.get(routeId) || null,
                });
                logger.info({ stops: euskotrenTimetable.size }, "euskotren: timetable built");
            } catch (e) {
                logger.warn(e as Error, "euskotren: failed to build timetable");
            }

            // Keep GTFS files cached in tmpdir for next startup / fetchStopTimes
        } catch (e) {
            logger.error(e, "euskotren: stops sync failed");
        }
    }

    async getTimetable(stopCode: string, line: string): Promise<Record<"laborables" | "sabado" | "domingo", number[]> | null> {
        await ensureEuskotrenTimetable();
        if (!euskotrenTimetable) {
            logger.warn("euskotren: timetable not available");
            return null;
        }
        const byLine = euskotrenTimetable.get(stopCode);
        if (!byLine) return null;
        const byDay = byLine.get(line);
        if (byDay) return { laborables: byDay.laborables, sabado: byDay.sabado, domingo: byDay.domingo };
        const keys = [...byLine.keys()];
        if (keys.length === 1) {
            const d = byLine.get(keys[0])!;
            return { laborables: d.laborables, sabado: d.sabado, domingo: d.domingo };
        }
        return null;
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        // Try GTFS-RT trip updates (real-time) — currently always falls through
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
            }
        } catch { /* GTFS-RT unavailable */ }

        // Static schedule from GTFS (built during daily syncStops, or loaded/downloaded on demand)
        if (!gtfsSchedule) {
            let dir = getCachedGtfsDir();
            if (!dir) {
                logger.info("euskotren: no cached GTFS files, downloading on demand");
                dir = await downloadGtfs();
            }
            if (dir) gtfsSchedule = buildGtfsSchedule(dir);
        }
        if (!gtfsSchedule) {
            logger.warn("euskotren: no GTFS schedule available");
            return [];
        }
        const entries = gtfsSchedule.get(stopCode);
        if (!entries || entries.length === 0) return [];

        const now = new Date();
        const currentSecs = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();

        // Group unique arrival times by line, then find next departure per line (allow wrap past midnight)
        const byLine = new Map<string, Set<number>>();
        for (const e of entries) {
            if (!byLine.has(e.lineCode)) byLine.set(e.lineCode, new Set());
            byLine.get(e.lineCode)!.add(e.arrivalSeconds);
        }

        const results: ProviderStopTime[] = [];
        for (const [lc, secSet] of byLine) {
            const arrivals = Array.from(secSet).sort((a, b) => a - b);
            const nextIdx = arrivals.findIndex((s) => s >= currentSecs);
            let nextSecs: number;
            let secondSecs: number | undefined;
            if (nextIdx >= 0) {
                nextSecs = arrivals[nextIdx];
                secondSecs = arrivals.length > nextIdx + 1 ? arrivals[nextIdx + 1] : undefined;
            } else {
                nextSecs = arrivals[0] + 86400;
                secondSecs = arrivals.length > 1 ? arrivals[1] + 86400 : undefined;
            }
            const diffMin = Math.round((nextSecs - currentSecs) / 60);
            const mins2 = secondSecs !== undefined ? Math.round(Math.max(0, (secondSecs - currentSecs) / 60)) : 0;
            results.push({
                minutes: [Math.max(0, diffMin), Math.max(0, mins2)],
                destiny: LINE_DESCRIPTIONS[lc] || lc,
                line: lc,
            });
        }

        results.sort((a, b) => a.minutes[0] - b.minutes[0]);
        return results;
    }

    async syncVehiclePositions(): Promise<void> {}
    async syncAlerts(): Promise<void> {}
    async syncTripUpdates(): Promise<void> {}
}

export const euskotrenProvider = new EuskotrenProvider();

/** @internal used in tests to reset caches between test runs */
export function _resetEuskotrenCache() {
    gtfsSchedule = null;
}