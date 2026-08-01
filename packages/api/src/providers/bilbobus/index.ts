import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql, inArray, and, notInArray } from "drizzle-orm";
import { logger } from "../../lib/logger";
import AdmZip from "adm-zip";
import { readFileSync, mkdirSync, writeFileSync, existsSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { buildTimetable, computeServiceDayTypes, parseTimetableCsv, type Timetable } from "../../services/timetable";

const COMPANY = "bilbobus";
const FETCH_TIMEOUT = 120_000;

async function fetchCsv(url: string): Promise<string> {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT), headers: { ...BROWSER_HEADERS, Accept: "text/csv,application/json,*/*", Referer: "https://www.bilbao.eus/opendata/es/" } });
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

const GTFS_TMPDIR_BILBO = join(tmpdir(), "bilbobus-gtfs");
const LAST_SYNC_FILE_BILBO = join(GTFS_TMPDIR_BILBO, ".lastsync");
const ONE_DAY_MS = 86_400_000;

function hasFreshCacheBilbo(): boolean {
    try {
        if (!existsSync(LAST_SYNC_FILE_BILBO)) return false;
        const ts = parseInt(readFileSync(LAST_SYNC_FILE_BILBO, "utf8").trim(), 10);
        if (isNaN(ts)) return false;
        return Date.now() - ts < ONE_DAY_MS;
    } catch {
        return false;
    }
}

async function downloadAndParseGtfs() {
    const zipUrl = "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/bilbobus.zip";
    const tmpDir = GTFS_TMPDIR_BILBO;

    if (hasFreshCacheBilbo() && existsSync(join(tmpDir, "routes.txt"))) {
        return tmpDir;
    }

    if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(tmpDir, { recursive: true });

    const res = await fetch(zipUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
    const buf = Buffer.from(await res.arrayBuffer());
    const zipPath = join(tmpDir, "bilbobus.zip");
    writeFileSync(zipPath, buf);

    const zip = new AdmZip(zipPath);
    zip.extractAllTo(tmpDir, true);
    writeFileSync(LAST_SYNC_FILE_BILBO, String(Date.now()));

    return tmpDir;
}

/** Returns the cached GTFS directory without downloading, even if the cache is older than 24h. */
function getCachedGtfsDirBilbo(): string | null {
    const tmpDir = GTFS_TMPDIR_BILBO;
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
function buildGtfsScheduleBilbo(dir: string): Map<string, Array<{ lineCode: string; arrivalSeconds: number; tripId: string }>> | null {
    try {
        const stopsData = readCsv(join(dir, "stops.txt"));
        const routesData = readCsv(join(dir, "routes.txt"));
        const tripsData = readCsv(join(dir, "trips.txt"));
        const stopTimesData = readCsv(join(dir, "stop_times.txt"));

        const stopIdToCode = new Map<string, string>();
        for (const s of stopsData) {
            if (s.stop_id) stopIdToCode.set(s.stop_id, s.stop_code || s.stop_id);
        }

        const routesMap = new Map<string, string>();
        for (const r of routesData) routesMap.set(r.route_id, r.route_short_name || r.route_id);

        const tripsMap = new Map<string, { routeId: string; direction: string }>();
        for (const t of tripsData) tripsMap.set(t.trip_id, { routeId: t.route_id, direction: t.direction_id === "0" ? "ida" : "vuelta" });

        const schedule = new Map<string, Array<{ lineCode: string; arrivalSeconds: number; tripId: string }>>();
        for (const st of stopTimesData) {
            const tripInfo = tripsMap.get(st.trip_id);
            if (!tripInfo) continue;
            const lineCode = routesMap.get(tripInfo.routeId) || tripInfo.routeId;
            const publicCode = stopIdToCode.get(st.stop_id) || st.stop_id;
            const parts = (st.arrival_time || "00:00:00").split(":");
            const secs = parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + parseInt(parts[2]);
            if (!schedule.has(publicCode)) schedule.set(publicCode, []);
            schedule.get(publicCode)!.push({ lineCode, arrivalSeconds: secs, tripId: st.trip_id });
        }
        gtfsTrips = tripsMap;
        gtfsRoutes = routesMap;
        logger.info({ stops: schedule.size, entries: Array.from(schedule.values()).reduce((a, b) => a + b.length, 0) }, "Bilbobus: GTFS schedule loaded from cache");
        return schedule;
    } catch (e) {
        logger.warn(e, "Bilbobus: failed to build GTFS schedule from cache");
        return null;
    }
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

// Cache for live times per line (primary source)
const liveLineCache = new Map<string, { data: Array<{ codParada: string; tiempo: number }>; timestamp: number }>();
const LIVE_LINE_CACHE_TTL = 30_000;

// Periodically evict stale entries from liveLineCache
setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of liveLineCache) {
        if (now - entry.timestamp >= LIVE_LINE_CACHE_TTL) {
            liveLineCache.delete(key);
        }
    }
}, LIVE_LINE_CACHE_TTL * 2);
// Cache for the full stop-times CSV (fallback)
let cachedStopTimes: Array<{ lineCode: string; description: string; stopCode: string; stopName: string; minutes: number }> | null = null;
let lastCsvFetchTime = 0;
const CSV_CACHE_TTL = 60_000;
// GTFS schedule fallback: stopCode → scheduled arrivals (computed from stop_times.txt during sync)
let gtfsSchedule: Map<string, Array<{ lineCode: string; arrivalSeconds: number; tripId: string }>> | null = null;

// Full per-stop, per-line, per-day-type timetable (GTFS), used by the timetable endpoint
let bilboTimetable: Timetable | null = null;
let bilboTimetablePromise: Promise<void> | null = null;

/** Builds the full per-stop timetable from the cached/downloaded GTFS, on demand. */
function ensureBilboTimetable(): Promise<void> {
    if (bilboTimetable) return Promise.resolve();
    if (!bilboTimetablePromise) {
        bilboTimetablePromise = (async () => {
            try {
                const dir = await downloadAndParseGtfs();
                const stopsData = readCsv(join(dir, "stops.txt"));
                const routesData = readCsv(join(dir, "routes.txt"));
                const tripsData = readCsv(join(dir, "trips.txt"));
                const stopTimesData = readCsv(join(dir, "stop_times.txt"));
                const stopIdToCode = new Map<string, string>();
                for (const s of stopsData) if (s.stop_id) stopIdToCode.set(s.stop_id, s.stop_code || s.stop_id);
                const routeToLine = new Map<string, string>();
                for (const r of routesData) routeToLine.set(r.route_id, r.route_short_name || r.route_id);
                const calendarRows = parseTimetableCsv(readFileSync(join(dir, "calendar.txt"), "utf8"));
                const serviceDayTypes = computeServiceDayTypes(calendarRows, parseTimetableCsv(readFileSync(join(dir, "calendar_dates.txt"), "utf8")));
                bilboTimetable = buildTimetable({
                    trips: tripsData,
                    stopTimes: stopTimesData,
                    serviceDayTypes,
                    resolveStop: (stopId) => stopIdToCode.get(stopId) || null,
                    resolveLine: (routeId) => routeToLine.get(routeId) || null,
                });
                logger.info({ stops: bilboTimetable.size }, "Bilbobus: timetable built (lazy)");
            } catch (e) {
                logger.warn(e as Error, "Bilbobus: lazy timetable build failed");
            } finally {
                bilboTimetablePromise = null;
            }
        })();
    }
    return bilboTimetablePromise;
}
let gtfsTrips: Map<string, { routeId: string; direction: string }> | null = null;
let gtfsRoutes: Map<string, string> | null = null;
// Description cache for line codes (avoids repeated DB queries)
const lineDescCache = new Map<string, string>();

/** When the API returns the line number as the destination, derive from the line description */
async function enrichDestiny(results: ProviderStopTime[]): Promise<void> {
    if (!results.length) return;
    for (const item of results) {
        if (!item.destiny || item.destiny === item.line) {
            let desc = lineDescCache.get(item.line);
            if (!desc) {
                try {
                    const [row] = await db.select({ description: lines.description })
                        .from(lines).where(eq(lines.code, item.line)).limit(1);
                    desc = row?.description || "";
                    if (desc) lineDescCache.set(item.line, desc);
                } catch { continue; }
            }
            if (desc && desc !== item.line) {
                const parts = desc.split(" - ");
                item.destiny = parts[parts.length - 1]?.trim() || desc;
            }
        }
    }
}
// Reusable session cookies for line API (all cookies including TS)
let sessionCookies = "";
let sessionTimestamp = 0;
const SESSION_TTL = 300_000; // 5 min

async function ensureSession(): Promise<string> {
    if (sessionCookies && Date.now() - sessionTimestamp < SESSION_TTL) {
        logger.trace({ haveCookies: true }, "Bilbobus: session reused from cache");
        return sessionCookies;
    }
    try {
        logger.info("Bilbobus: fetching new session from bilbao.eus");
        const res = await fetch("https://www.bilbao.eus/cs/Satellite/bilbobus/es/lineas-bilbobus/horarios-y-tiempos-de-espera", {
            headers: BROWSER_HEADERS,
            signal: AbortSignal.timeout(10_000),
        });
        logger.info({ status: res.status, statusText: res.statusText, statusOk: res.ok }, "Bilbobus: session GET response");
        // Collect ALL cookies from response (JSESSIONID, TS cookies, etc.)
        const allCookies: string[] = [];
        // Bun/standard fetch supports getSetCookie() returning an array
        if (typeof res.headers.getSetCookie === "function") {
            const setCookieHeaders = res.headers.getSetCookie();
            logger.info({ cookieCount: setCookieHeaders.length }, "Bilbobus: raw set-cookie headers");
            for (const sc of setCookieHeaders) {
                const nameVal = sc.split(";")[0]; // Take only name=value part
                if (nameVal) allCookies.push(nameVal);
            }
        } else {
            // Fallback: parse single set-cookie header
            const sc = res.headers.get("set-cookie");
            if (sc) {
                const parts = sc.split(",").map((s) => s.trim());
                for (const part of parts) {
                    const nameVal = part.split(";")[0];
                    if (nameVal) allCookies.push(nameVal);
                }
            }
        }
        if (allCookies.length > 0) {
            sessionCookies = allCookies.join("; ");
            logger.info({ cookieCount: allCookies.length, cookies: allCookies.map((c) => c.split("=")[0]) }, "Bilbobus: session cookies obtained");
        } else {
            logger.warn("Bilbobus: no cookies received in session response");
        }
        sessionTimestamp = Date.now();
    } catch (e) {
        logger.warn(e, "Bilbobus: session fetch failed");
    }
    return sessionCookies;
}

async function fetchLineLiveTimes(lineCode: string): Promise<Array<{ codParada: string; tiempo: number }> | null> {
    const cached = liveLineCache.get(lineCode);
    if (cached && Date.now() - cached.timestamp < LIVE_LINE_CACHE_TTL) {
        logger.debug({ lineCode, age: Date.now() - cached.timestamp }, "Bilbobus: live line cache hit");
        return cached.data;
    }
    logger.info({ lineCode }, "Bilbobus: fetching live times for line");
    try {
        const cookie = await ensureSession();
        const hasCookie = !!cookie;
        logger.info({ lineCode, hasCookie }, "Bilbobus: POSTing to Satellite API");
        const res = await fetch("https://www.bilbao.eus/cs/Satellite?pagename=Bilbaonet%2FComunes%2FPresentacion%2FBBUS_pintarRecorrido_Ajax", {
            method: "POST",
            headers: {
                ...BROWSER_HEADERS,
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                "X-Requested-With": "XMLHttpRequest",
                Referer: `https://www.bilbao.eus/cs/Satellite/bilbobus/es/linea?temporada_linea=23&codLinea=${lineCode}`,
                "sec-fetch-dest": "empty",
                "sec-fetch-mode": "cors",
                "sec-fetch-site": "same-origin",
                ...(cookie ? { Cookie: cookie } : {}),
            },
            body: `codLinea=${lineCode}&temporada=23&language=es`,
            signal: AbortSignal.timeout(10_000),
        });
        logger.info({ lineCode, status: res.status, statusText: res.statusText }, "Bilbobus: Satellite API response");
        if (!res.ok) {
            logger.warn({ lineCode, status: res.status }, "Bilbobus: Satellite API returned non-ok, falling back");
            return null;
        }
        const text = await res.text();
        logger.info({ lineCode, bodyLength: text.length, preview: text.slice(0, 120) }, "Bilbobus: Satellite API body");
        let data: any;
        try { data = JSON.parse(text); } catch {
            logger.warn({ lineCode, preview: text.slice(0, 200) }, "Bilbobus: Satellite API returned non-JSON");
            return null;
        }
        if (!Array.isArray(data)) {
            logger.warn({ lineCode, typeofData: typeof data }, "Bilbobus: Satellite API returned non-array");
            return null;
        }
        liveLineCache.set(lineCode, { data, timestamp: Date.now() });
        logger.info({ lineCode, stops: data.length }, "Bilbobus: live times cached");
        return data;
    } catch (e) {
        logger.warn(e, "Bilbobus: live times fetch failed for line %s", lineCode);
        return null;
    }
}

async function fetchStopTimesCsv(): Promise<typeof cachedStopTimes> {
    const now = Date.now();
    if (cachedStopTimes && now - lastCsvFetchTime < CSV_CACHE_TTL) return cachedStopTimes;
    const url = "https://www.bilbao.eus/aytoonline/jsp/opendata/bilbobus/od_horarios.jsp?idioma=c&formato=csv&tipo=espera";
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { ...BROWSER_HEADERS, Accept: "text/csv,application/json,*/*", Referer: "https://www.bilbao.eus/opendata/es/" } });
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
        lastCsvFetchTime = now;
        logger.info({ rows: results.length }, "Bilbobus: stop-times CSV refreshed");
        return results;
    } catch (e) {
        logger.error(e, "Bilbobus: stop-times CSV fetch failed");
        return cachedStopTimes;
    }
}

const MSG_GTFS = "GTFS schedule";
const BROWSER_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
    "Accept-Language": "es-ES,es;q=0.9",
    "Cache-Control": "no-cache",
    "Pragma": "no-cache",
    "sec-ch-ua": '"Not;A=Brand";v="8", "Chromium";v="120", "Brave";v="120"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
};

/** Compute next bus minutes from GTFS static schedule for a given stop code */
async function computeGtfsTimes(stopCode: string): Promise<Array<{ lineCode: string; minutes: number; description: string }> | null> {
    if (!gtfsSchedule) {
        let dir = getCachedGtfsDirBilbo();
        if (!dir) {
            logger.info("Bilbobus: no cached GTFS files, downloading on demand");
            dir = await downloadAndParseGtfs();
        }
        if (dir) gtfsSchedule = buildGtfsScheduleBilbo(dir);
    }
    if (!gtfsSchedule) return null;
    const entries = gtfsSchedule.get(stopCode);
    if (!entries || entries.length === 0) return null;
    const now = new Date();
    const currentSecs = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    // Group by line, take the next arrival per line (allow wrap past midnight)
    const byLine = new Map<string, number[]>();
    for (const e of entries) {
        if (!byLine.has(e.lineCode)) byLine.set(e.lineCode, []);
        byLine.get(e.lineCode)!.push(e.arrivalSeconds);
    }
    const results: Array<{ lineCode: string; minutes: number; description: string }> = [];
    for (const [lineCode, arrivals] of byLine) {
        arrivals.sort((a, b) => a - b);
        let nextSecs = arrivals.find((s) => s >= currentSecs);
        // If no more today, wrap to first tomorrow
        if (nextSecs === undefined) nextSecs = arrivals[0] + 86400;
        const diffMin = Math.round((nextSecs - currentSecs) / 60);
        // Look up description from cache or DB
        let desc = lineDescCache.get(lineCode);
        if (!desc) {
            try {
                const [row] = await db.select({ description: lines.description })
                    .from(lines).where(eq(lines.code, lineCode)).limit(1);
                desc = row?.description || lineCode;
                lineDescCache.set(lineCode, desc);
            } catch { desc = lineCode; }
        }
        results.push({ lineCode, minutes: Math.max(0, diffMin), description: desc });
    }
    return results;
}

/** @internal used in tests to reset caches between test runs */
export function _resetStopTimesCache() {
    cachedStopTimes = null;
    lastCsvFetchTime = 0;
    liveLineCache.clear();
    sessionCookies = "";
    sessionTimestamp = 0;
    gtfsSchedule = null;
    gtfsTrips = null;
    gtfsRoutes = null;
    lineDescCache.clear();
}

class BilbobusProvider implements TransportProvider {
    id = COMPANY;
    name = "Bilbobus";
    color = "#e63946";
    url = "bilbao.eus";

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
        // Remove lines that no longer exist in the source
        const synced = allLines.map((l) => l.code);
        const staleLines = await db.select({ code: lines.code }).from(lines)
            .where(and(eq(lines.company, COMPANY), notInArray(lines.code, synced)));
        if (staleLines.length) {
            await db.delete(lineStops).where(inArray(lineStops.lineCode, staleLines.map((s) => s.code)));
            await db.delete(lines).where(and(eq(lines.company, COMPANY), notInArray(lines.code, synced)));
            logger.info({ removed: staleLines.map((s) => s.code) }, "Bilbobus: removed stale lines");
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
            const syncedStopCodes = new Set<string>();
            let stopsInserted = 0;
            for (const s of stopsData) {
                const code = s.stop_code || s.stop_id;
                if (s.stop_id) stopIdToCode.set(s.stop_id, code);
                if (!code) continue;
                syncedStopCodes.add(code);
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

            // Remove stops that no longer exist in the current GTFS
            if (syncedStopCodes.size) {
                const keep = new Set(syncedStopCodes);
                const refs = await db.select({ code: lineStops.stopCode }).from(lineStops);
                for (const r of refs) keep.add(r.code);
                await db.delete(stops).where(and(eq(stops.company, COMPANY), notInArray(stops.code, [...keep])));
            }

            // Build GTFS schedule cache from stop_times for fallback
            gtfsSchedule = buildGtfsScheduleBilbo(dir);

            // Build full per-stop timetable (GTFS) for the timetable endpoint
            try {
                const calendarRows = parseTimetableCsv(readFileSync(join(dir, "calendar.txt"), "utf8"));
                const serviceDayTypes = computeServiceDayTypes(calendarRows, parseTimetableCsv(readFileSync(join(dir, "calendar_dates.txt"), "utf8")));
                bilboTimetable = buildTimetable({
                    trips: tripsData,
                    stopTimes: stopTimesData,
                    serviceDayTypes,
                    resolveStop: (stopId) => stopIdToCode.get(stopId) || null,
                    resolveLine: (routeId) => routeToLine.get(routeId) || null,
                });
                logger.info({ stops: bilboTimetable.size }, "Bilbobus: timetable built");
            } catch (e) {
                logger.warn(e as Error, "Bilbobus: failed to build timetable");
            }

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

            // Keep GTFS files cached in tmpdir
        } catch (e) {
            logger.error(e, "bilbobus: stops sync failed");
        }
        // Pre-warm session and line caches so times are available immediately
        ensureSession().catch(() => {});
        const dbLines = await db.select({ code: lines.code }).from(lines).where(eq(lines.company, COMPANY));
        for (const l of dbLines.slice(0, 5)) {
            fetchLineLiveTimes(l.code).catch(() => {});
        }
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

    async getTimetable(stopCode: string, line: string): Promise<Record<"laborables" | "sabado" | "domingo", number[]> | null> {
        await ensureBilboTimetable();
        if (!bilboTimetable) {
            logger.warn("Bilbobus: timetable not available");
            return null;
        }
        const byLine = bilboTimetable.get(stopCode);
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
        const _start = Date.now();
        // Extract numeric code (strip company: prefix if present)
        const numericCode = stopCode.includes(":") ? stopCode.split(":").pop()! : stopCode;
        logger.info({ stopCode, numericCode, company: COMPANY }, "Bilbobus: fetchStopTimes called");
        // Try API per line first — query DB with numeric code
        try {
            const lineCodes = await db.select({ lineCode: lineStops.lineCode })
                .from(lineStops)
                .innerJoin(lines, eq(lines.code, lineStops.lineCode))
                .where(and(eq(lineStops.stopCode, numericCode), eq(lines.company, COMPANY)));
            logger.info({ stopCode, numericCode, lineCodes: lineCodes.map((l) => l.lineCode) }, "Bilbobus: found lines for stop");
            if (lineCodes.length) {
                const results: ProviderStopTime[] = [];
                const seen = new Set<string>();
                for (const { lineCode } of lineCodes) {
                    if (seen.has(lineCode)) continue;
                    seen.add(lineCode);
                    const lineData = await fetchLineLiveTimes(lineCode);
                    if (!lineData) {
                        logger.warn({ stopCode, lineCode }, "Bilbobus: no live data for line, skipping");
                        continue;
                    }
                    // Match using numeric code (Satellite API returns numeric codParada)
                    const stopEntry = lineData.find((e) => e.codParada === numericCode);
                    if (stopEntry === undefined) {
                        logger.warn({ stopCode, numericCode, lineCode, availableStops: lineData.map((s) => s.codParada).slice(0, 10) }, "Bilbobus: stop not found in line response");
                        continue;
                    }
                    const [lineInfo] = await db.select({ description: lines.description })
                        .from(lines).where(eq(lines.code, lineCode)).limit(1);
                    const description = lineInfo?.description || lineCode;
                    const destiny = description.split(" - ").pop()?.trim() || "";
                    results.push({ minutes: [stopEntry.tiempo, 0], destiny, line: lineCode });
                }
                if (results.length > 0) {
                    await enrichDestiny(results);
                    logger.info({ stopCode, count: results.length, elapsed: Date.now() - _start }, "Bilbobus: live times SUCCESS");
                    return results;
                }
                logger.warn({ stopCode, lineCodes: Array.from(seen) }, "Bilbobus: live times returned no results for any line");
            } else {
                logger.warn({ stopCode, numericCode }, "Bilbobus: no lines found for this stop in Bilbobus DB");
            }
        } catch (e) {
            logger.warn(e, "Bilbobus: live times failed for stop %s", stopCode);
        }

        // Fallback 1: CSV-based approach — CSV uses numeric codes
        logger.info({ stopCode, numericCode }, "Bilbobus: falling back to CSV endpoint");
        const csvData = await fetchStopTimesCsv();
        if (csvData) {
            const csvResults: ProviderStopTime[] = [];
            const seen = new Set<string>();
            for (const row of csvData) {
                if (row.stopCode !== numericCode) continue;
                const key = `${row.lineCode}:${row.description}`;
                if (seen.has(key)) continue;
                seen.add(key);
                const destiny = row.description.split(" - ").pop()?.trim() || "";
                csvResults.push({ minutes: [row.minutes, 0], destiny, line: row.lineCode });
            }
            if (csvResults.length > 0) {
                await enrichDestiny(csvResults);
                logger.info({ stopCode, numericCode, count: csvResults.length, elapsed: Date.now() - _start, source: "csv" }, "Bilbobus: CSV fallback times");
                return csvResults;
            }
        }

        // Fallback 2: GTFS static schedule (no real-time, but better than nothing)
        logger.info({ stopCode, numericCode }, "Bilbobus: falling back to GTFS schedule");
        const gtfsTimes = await computeGtfsTimes(numericCode);
        if (gtfsTimes && gtfsTimes.length > 0) {
            const results: ProviderStopTime[] = gtfsTimes.map((t) => {
                const destiny = t.description.split(" - ").pop()?.trim() || "";
                return { minutes: [t.minutes, 0], destiny, line: t.lineCode };
            });
            await enrichDestiny(results);
            logger.info({ stopCode, count: results.length, source: MSG_GTFS }, "Bilbobus: GTFS schedule times");
            return results;
        }

        logger.warn({ stopCode, elapsed: Date.now() - _start }, "Bilbobus: all sources failed");
        return [];
    }
}

export const bilbobusProvider = new BilbobusProvider();

// Pre-warm session on module load
ensureSession().catch(() => {});
