import { Elysia } from "elysia";
import { db } from "../db";
import {
    lines,
    operators,
    stops,
    fares,
    farePrices,
    vehiclePositions,
    schedules,
    lineStops,
    notices,
} from "../db/schema";
import { eq, and, or, lte, gte, isNull, sql, inArray } from "drizzle-orm";
import { cache } from "../services/cache";
import { readFileSync, existsSync, readdirSync } from "fs";
import { join } from "path";
import { logger } from "../lib/logger";
import { syncAll, syncVehiclePositions, syncAlerts, syncTripUpdates, syncStops } from "../services/sync";
import { getProvider } from "../providers/registry";

const LINES_DATA_DIR = join(import.meta.dir, "..", "data", "lines");
const COORDS_PATH = join(import.meta.dir, "..", "data", "stops-coordinates.json");

let stopsCoordinates: Array<{ code: string; coordinates: { latitude: string; longitude: string } }> = [];
try {
    const raw: Array<{ code: string; coordinates: { latitude: string; longitude: string } }> = JSON.parse(readFileSync(COORDS_PATH, "utf-8"));
    const seen = new Set<string>();
    for (const s of raw) {
        const code = String(parseInt(s.code, 10));
        if (!code || seen.has(code)) continue;
        seen.add(code);
        stopsCoordinates.push({ code, coordinates: s.coordinates });
    }
} catch {
    logger.warn("Could not load stops coordinates");
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Parses a `lines-nearby` entryMap key of the form `{lineCode}:{company}:{direction}`.
 * Line codes may themselves contain colons (e.g. "sopelbus:L2"), so only the last
 * two segments are taken as company and direction.
 */
function parseEntryKey(key: string): { lineCode: string; company: string; direction: string } {
    const dirSep = key.lastIndexOf(":");
    const compSep = key.lastIndexOf(":", dirSep - 1);
    return {
        lineCode: key.slice(0, compSep),
        company: key.slice(compSep + 1, dirSep),
        direction: key.slice(dirSep + 1),
    };
}

const stopNames = new Map<string, string>();
const stopLines = new Map<string, string[]>();
const lineNames = new Map<string, string>();
const lineStopDirs = new Map<string, Map<string, string[]>>();
try {
    const files = readdirSync(LINES_DATA_DIR).filter((f) => f.endsWith(".json"));
    for (const file of files) {
        const data = JSON.parse(readFileSync(join(LINES_DATA_DIR, file), "utf-8"));
        const lineCode = data.code;
        if (!lineCode) continue;
        lineNames.set(lineCode, data.name || lineCode);
        const lineDirMap = new Map<string, string[]>();
        lineStopDirs.set(lineCode, lineDirMap);
        for (const key of ["paradasIda", "paradasVuelta"]) {
            const direction = key === "paradasIda" ? "IDA" : "VUELTA";
            for (const s of data[key] || []) {
                if (s.code) {
                    const stripped = String(parseInt(s.code, 10));
                    if (s.name && !stopNames.has(stripped)) stopNames.set(stripped, s.name);
                    if (!stopLines.has(stripped)) stopLines.set(stripped, []);
                    const arr = stopLines.get(stripped)!;
                    if (!arr.includes(lineCode)) arr.push(lineCode);
                    if (!lineDirMap.has(stripped)) lineDirMap.set(stripped, []);
                    const dirs = lineDirMap.get(stripped)!;
                    if (!dirs.includes(direction)) dirs.push(direction);
                }
            }
        }
    }
} catch (e) {
    logger.warn(e, "Could not load stop names from line files");
}
stopsCoordinates = stopsCoordinates.filter(s => stopNames.has(s.code));
logger.info({ stopNames: stopNames.size, lineFiles: stopLines.size, coordsWithName: stopsCoordinates.length }, "Loaded stop data");

function companyFilter(company: string | undefined) {
    return company ? eq(lines.company, company) : undefined;
}

/**
 * Resuelve el idioma solicitado para datos localizados. Fuente: query `lang`
 * (o cabecera Accept-Language). Devuelve "eu" | "es".
 */
function resolveLang(value: string | undefined): "eu" | "es" {
    if (value && (value === "eu" || value === "es")) return value;
    return "es";
}

/** Devuelve la descripción de una alerta en el idioma pedido. */
function localizedDescription(alert: any, lang: "eu" | "es"): string {
    if (lang === "eu" && alert?.descriptionEu) return alert.descriptionEu;
    return alert?.descriptionEs || alert?.descriptionEu || "";
}

function companyFilterStops(company: string | undefined) {
    return company ? eq(stops.company, company) : undefined;
}

type NearbyStop = { code: string; name: string; latitude: number; longitude: number; distance: number; company?: string; lines?: string[] };

/**
 * Collapses stops that are the SAME physical stop registered under several
 * codes by the SAME provider (some providers store exact duplicates and
 * name-coded duplicates, and the in-memory Bizkaibus data shares numeric codes
 * with kbus at the same pole).
 *
 * Very conservative on purpose: a stop is only merged when it is clearly the
 * same stop as an already-kept one — i.e. close enough (7 m) and sharing the
 * same (line, direction) service, or sharing the same normalized name AND the
 * same company. Stops from DIFFERENT companies are never merged (the same bus
 * stop pole is often served by several operators, and each one is a real
 * stop), and ida/vuelta stops of the same line are always kept apart.
 */
async function dedupeNearbyStops(nearby: NearbyStop[]): Promise<NearbyStop[]> {
    if (nearby.length < 2) return nearby;
    // stop code -> set of "line:direction" pairs (in-memory bizkaibus + DB line_stops)
    const lineDirInfo = new Map<string, Set<string>>();
    for (const s of nearby) {
        const set = new Set<string>();
        for (const line of s.lines || stopLines.get(s.code) || []) {
            for (const dir of lineStopDirs.get(line)?.get(s.code) || []) {
                set.add(`${line}:${dir.toLowerCase()}`);
            }
        }
        lineDirInfo.set(s.code, set);
    }
    const rows = await db.select({
        stopCode: lineStops.stopCode,
        lineCode: lineStops.lineCode,
        direction: lineStops.direction,
    }).from(lineStops).where(inArray(lineStops.stopCode, nearby.map((s) => s.code)));
    for (const r of rows) {
        const set = lineDirInfo.get(r.stopCode) || new Set();
        set.add(`${r.lineCode}:${(r.direction || "").toLowerCase()}`);
        lineDirInfo.set(r.stopCode, set);
    }

    const STOP_MERGE_KM = 0.007; // 7 m
    const normalizeName = (n: string): string =>
        (n || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

    const isIdaVueltaPair = (a: NearbyStop, b: NearbyStop): boolean => {
        const aDirs = lineDirInfo.get(a.code);
        const bDirs = lineDirInfo.get(b.code);
        if (!aDirs || !bDirs || aDirs.size === 0 || bDirs.size === 0) return false;
        for (const key of aDirs) {
            const sep = key.lastIndexOf(":");
            const line = key.slice(0, sep);
            const dir = key.slice(sep + 1);
            if (bDirs.has(`${line}:${dir === "ida" ? "vuelta" : "ida"}`)) return true;
        }
        return false;
    };
    const sharesService = (a: NearbyStop, b: NearbyStop): boolean => {
        const aDirs = lineDirInfo.get(a.code);
        const bDirs = lineDirInfo.get(b.code);
        if (!aDirs || !bDirs) return false;
        for (const key of aDirs) if (bDirs.has(key)) return true;
        return false;
    };
    const sameCompany = (a: NearbyStop, b: NearbyStop): boolean =>
        (a.company || "").toLowerCase() === (b.company || "").toLowerCase() && !!a.company;
    const sameName = (a: NearbyStop, b: NearbyStop): boolean => {
        const na = normalizeName(a.name);
        return na !== "" && na === normalizeName(b.name);
    };

    const deduped: NearbyStop[] = [];
    for (const s of nearby) {
        let matched: NearbyStop | null = null;
        for (const k of deduped) {
            if (haversineKm(k.latitude, k.longitude, s.latitude, s.longitude) >= STOP_MERGE_KM) continue;
            if (isIdaVueltaPair(k, s)) continue; // legitimately different ida/vuelta stops
            if (sharesService(k, s)) { matched = k; break; }
            if (sameCompany(k, s) && sameName(k, s)) { matched = k; break; }
        }
        if (!matched) { deduped.push(s); continue; }
        // When collapsing, prefer keeping the stop that belongs to a line (the
        // name-coded duplicate is often the orphan; the numeric one has the lines).
        const sHasLines = (lineDirInfo.get(s.code)?.size || 0) > 0;
        const kHasLines = (lineDirInfo.get(matched.code)?.size || 0) > 0;
        if (sHasLines && !kHasLines) {
            const idx = deduped.indexOf(matched);
            if (idx >= 0) deduped[idx] = s;
        }
    }
    return deduped;
}

function withCompany<T>(base: T, filter: ReturnType<typeof companyFilter>): T | any[] {
    return filter ? and(base as any, filter) : base;
}

export const apiRoutes = new Elysia()
    .get("/api/stops-nearby", async ({ query }) => {
        const lat = parseFloat(query.lat as string);
        const lon = parseFloat(query.lon as string);
        const radius = parseFloat(query.radius as string) || 1;
        if (isNaN(lat) || isNaN(lon)) return [];
        const seen = new Set<string>();
        const nearby: NearbyStop[] = [];
        // Nearby stops from in-memory Bizkaibus data
        for (const s of stopsCoordinates) {
            if (seen.has(s.code)) continue;
            seen.add(s.code);
            const slat = parseFloat(s.coordinates.latitude);
            const slon = parseFloat(s.coordinates.longitude);
            if (isNaN(slat) || isNaN(slon)) continue;
            const d = haversineKm(lat, lon, slat, slon);
            if (d <= radius) nearby.push({ code: s.code, name: stopNames.get(s.code) || "Parada " + s.code, lines: stopLines.get(s.code) || [], latitude: slat, longitude: slon, distance: d, company: "bizkaibus" });
        }
        // Nearby stops from DB (kbus, bilbobus, etc.)
        const dbStops = await db.select({
            code: stops.code,
            name: stops.name,
            customName: stops.customName,
            latitude: stops.latitude,
            longitude: stops.longitude,
            customLatitude: stops.customLatitude,
            customLongitude: stops.customLongitude,
            company: stops.company,
        }).from(stops).where(sql`company != 'bizkaibus' AND ((latitude IS NOT NULL AND longitude IS NOT NULL) OR (custom_latitude IS NOT NULL AND custom_longitude IS NOT NULL))`);
        for (const s of dbStops) {
            const parsed = parseInt(s.code, 10);
            const code = !isNaN(parsed) ? String(parsed) : s.code;
            if (seen.has(code)) continue;
            seen.add(code);
            const slat = parseFloat(s.customLatitude ?? s.latitude!);
            const slon = parseFloat(s.customLongitude ?? s.longitude!);
            if (isNaN(slat) || isNaN(slon)) continue;
            const d = haversineKm(lat, lon, slat, slon);
            if (d <= radius) nearby.push({ code, name: s.customName || s.name || "Parada " + code, lines: [], latitude: slat, longitude: slon, distance: d, company: s.company });
        }
        nearby.sort((a, b) => a.distance - b.distance);
        // Stop the API from truncating: with map clustering the front needs every
        // stop in the visible area, not just the first N.
        const limit = Math.min(Math.max(parseInt(query.limit as string) || 5000, 1), 5000);
        const deduped = await dedupeNearbyStops(nearby);
        return deduped.slice(0, limit);
    })
    .get("/api/lines-nearby", async ({ query }) => {
        const lat = parseFloat(query.lat as string);
        const lon = parseFloat(query.lon as string);
        const radius = parseFloat(query.radius as string) || 1;
        const page = Math.max(1, parseInt(query.page as string) || 1);
        const limit = Math.min(Math.max(1, parseInt(query.limit as string) || 15), 100);
        if (isNaN(lat) || isNaN(lon)) return { data: [], total: 0, page, limit };
        const seen = new Set<string>();
        const entryMap = new Map<string, { direction: string; destination: string; stop: { code: string; name: string; distance: number; latitude: number; longitude: number } }>();
        // Nearby lines from in-memory Bizkaibus data
        for (const s of stopsCoordinates) {
            if (seen.has(s.code)) continue;
            seen.add(s.code);
            const slat = parseFloat(s.coordinates.latitude);
            const slon = parseFloat(s.coordinates.longitude);
            if (isNaN(slat) || isNaN(slon)) continue;
            const d = haversineKm(lat, lon, slat, slon);
            if (d > radius) continue;
            const lineCodes = stopLines.get(s.code) || [];
            for (const lineCode of lineCodes) {
                const dirs = lineStopDirs.get(lineCode)?.get(s.code) || ["IDA"];
                const lineName = lineNames.get(lineCode) || lineCode;
                const parts = lineName.split(" - ");
                for (const direction of dirs) {
                    const key = `${lineCode}:bizkaibus:${direction}`;
                    const existing = entryMap.get(key);
                    if (!existing || d < existing.stop.distance) {
                        const destination = direction === "IDA"
                            ? parts[parts.length - 1] || ""
                            : parts[0] || "";
                        entryMap.set(key, { direction, destination, stop: { code: s.code, name: stopNames.get(s.code) || "Parada " + s.code, distance: d, latitude: slat, longitude: slon, company: "bizkaibus" } });
                    }
                }
            }
        }
        // Nearby lines from DB (kbus, bilbobus, etc.)
        const dbLineStops = await db.select({
            stopCode: stops.code,
            stopName: stops.name,
            customStopName: stops.customName,
            stopLat: stops.latitude,
            stopLon: stops.longitude,
            customStopLat: stops.customLatitude,
            customStopLon: stops.customLongitude,
            company: lines.company,
            lineCode: lineStops.lineCode,
            direction: lineStops.direction,
        })
        .from(lineStops)
        .innerJoin(lines, eq(lines.code, lineStops.lineCode))
        .leftJoin(stops, sql`${stops.code} = ${lineStops.stopCode} AND ${stops.company} = ${lines.company}`)
        .where(sql`lines.company != 'bizkaibus' AND ((stops.latitude IS NOT NULL AND stops.longitude IS NOT NULL) OR (stops.custom_latitude IS NOT NULL AND stops.custom_longitude IS NOT NULL))`);
        const dbLineInfo = new Map<string, string>();
        const dbLines = await db.select({ code: lines.code, description: lines.description, company: lines.company }).from(lines).where(sql`company != 'bizkaibus'`);
        for (const l of dbLines) dbLineInfo.set(`${l.code}:${l.company}`, l.description || l.code);
        for (const s of dbLineStops) {
            const parsed = parseInt(s.stopCode, 10);
            const code = !isNaN(parsed) ? String(parsed) : s.stopCode;
            const slat = parseFloat(s.customStopLat ?? s.stopLat!);
            const slon = parseFloat(s.customStopLon ?? s.stopLon!);
            if (isNaN(slat) || isNaN(slon)) continue;
            const d = haversineKm(lat, lon, slat, slon);
            if (d > radius) continue;
            const lineCompanyKey = `${s.lineCode}:${s.company}`;
            const lineName = dbLineInfo.get(lineCompanyKey) || s.lineCode;
            const parts = lineName.split(/\s*[–-]\s*/);
            const direction = s.direction === "vuelta" ? "VUELTA" : "IDA";
            const key = `${s.lineCode}:${s.company}:${direction}`;
            const existing = entryMap.get(key);
            if (!existing || d < existing.stop.distance) {
                let destination = direction === "IDA"
                    ? parts[parts.length - 1] || ""
                    : parts[0] || "";
                destination = destination.replace(/^Línea\s+\d+:\s*/i, "").trim();
                entryMap.set(key, { direction, destination, stop: { code, name: s.customStopName || s.stopName || "Parada " + code, distance: d, latitude: slat, longitude: slon, company: s.company } });
            }
        }
        // If a line has only one direction found, expand search for the other direction
        const expandedRadius = radius * 2;
        const lineDirs = new Map<string, Set<string>>();
        for (const key of entryMap.keys()) {
            const { lineCode: lc, direction: dir } = parseEntryKey(key);
            if (!lineDirs.has(lc)) lineDirs.set(lc, new Set());
            lineDirs.get(lc)!.add(dir);
        }
        for (const [lc, dirs] of lineDirs) {
            if (dirs.size >= 2) continue;
            // Try to find the missing direction stops with a larger radius
            const missingDir = dirs.has("IDA") ? "VUELTA" : "IDA";
            const missingKey = `${lc}:bizkaibus:${missingDir}`;
            if (entryMap.has(missingKey)) continue;
            // Search all stops for this line with expanded radius
            const stopsForLine = lineStopDirs.get(lc);
            if (!stopsForLine) continue;
            for (const [stopCode, stopDirs] of stopsForLine) {
                if (!stopDirs.includes(missingDir)) continue;
                // Actually search by stop code coordinates
                const coord = stopsCoordinates.find((sc) => sc.code === stopCode);
                if (!coord) continue;
                const slat = parseFloat(coord.coordinates.latitude);
                const slon = parseFloat(coord.coordinates.longitude);
                if (isNaN(slat) || isNaN(slon)) continue;
                const d = haversineKm(lat, lon, slat, slon);
                if (d > expandedRadius) continue;
                const lineName = lineNames.get(lc) || lc;
                const parts = lineName.split(" - ");
                const destination = missingDir === "IDA"
                    ? parts[parts.length - 1] || ""
                    : parts[0] || "";
                entryMap.set(missingKey, { direction: missingDir, destination, stop: { code: stopCode, name: stopNames.get(stopCode) || "Parada " + stopCode, distance: d, latitude: slat, longitude: slon, company: "bizkaibus" } });
            }
        }
        const customOverrides = new Map<string, { customCode: string | null; customDescription: string | null }>();
        const dbCustom = await db.select({ code: lines.code, customCode: lines.customCode, customDescription: lines.customDescription }).from(lines);
        for (const l of dbCustom) customOverrides.set(l.code, { customCode: l.customCode, customDescription: l.customDescription });

        const grouped = new Map<string, { line: string; displayCode: string; lineName: string; displayName: string; entries: { direction: string; destination: string; stop: { code: string; name: string; distance: number; latitude: number; longitude: number; company?: string } }[] }>();
        for (const [key, entry] of entryMap) {
            const { lineCode, company } = parseEntryKey(key);
            const override = customOverrides.get(lineCode);
            const ln = lineNames.get(lineCode) || dbLineInfo.get(`${lineCode}:${company}`) || lineCode;
            const groupKey = `${lineCode}:${company}`;
            if (!grouped.has(groupKey)) {
                grouped.set(groupKey, {
                    line: lineCode,
                    displayCode: override?.customCode || lineCode,
                    lineName: ln,
                    displayName: override?.customDescription || ln,
                    entries: [],
                });
            }
            grouped.get(groupKey)!.entries.push(entry);
        }
        const result = Array.from(grouped.values());
        result.sort((a, b) => Math.min(...a.entries.map((e) => e.stop.distance)) - Math.min(...b.entries.map((e) => e.stop.distance)));
        const total = result.length;
        const offset = (page - 1) * limit;
        return { data: result.slice(offset, offset + limit), total, page, limit };
    })
    .get("/api/lines", async ({ query: { company, lang } }) => {
        const q = db
            .select({
                code: lines.code,
                customCode: lines.customCode,
                description: lines.description,
                customDescription: lines.customDescription,
                operator: operators.name,
                fareCode: lines.fareCode,
                type: resolveLang(lang as string) === "eu" ? lines.typeEu : lines.typeEs,
                company: lines.company,
            })
            .from(lines)
            .leftJoin(operators, eq(operators.code, lines.operatorCode));
        const f = companyFilter(company as string | undefined);
        return f ? q.where(f) : q;
    })
    .get("/api/lines/:code", async ({ params: { code }, query: { company } }) => {
        const f = companyFilter(company as string | undefined);
        const cond = f ? and(eq(lines.code, code), f) : eq(lines.code, code);
        const [line] = await db
            .select()
            .from(lines)
            .where(cond)
            .leftJoin(operators, eq(operators.code, lines.operatorCode))
            .limit(1);
        if (!line) return new Response("Not found", { status: 404 });
        return line;
    })
    .get("/api/lines/:code/schedules", async ({ params: { code }, query: { company, lang } }) => {
        const f = companyFilter(company as string | undefined);
        const cond = f ? and(eq(schedules.lineCode, code), f) : eq(schedules.lineCode, code);
        const rows = await db.select().from(schedules).where(cond).orderBy(schedules.periodFrom);
        const l = resolveLang(lang as string);
        return rows.map((s) => ({
            ...s,
            departure: l === "eu" ? s.departureEu : s.departureEs,
            return: l === "eu" ? s.returnEu : s.returnEs,
        }));
    })
    .get("/api/stops", async ({ query }) => {
        const company = query.company as string | undefined;
        const f = companyFilterStops(company);

        if (query.bbox) {
            const [south, west, north, east] = (query.bbox as string).split(",").map(Number);
            const bboxCond = sql`CAST(latitude AS numeric) BETWEEN ${south} AND ${north} AND CAST(longitude AS numeric) BETWEEN ${west} AND ${east}`;
            return db.select().from(stops).where(f ? and(f, bboxCond) : bboxCond);
        }

        if (query.search) {
            const searchCond = sql`name ILIKE ${`%${query.search}%`}`;
            return db.select().from(stops).where(f ? and(f, searchCond) : searchCond).limit(50);
        }

        const q = db.select().from(stops).limit(100);
        return f ? q.where(f) : q;
    })
    .get("/api/stops/:code", async ({ params: { code }, query: { company } }) => {
        const f = companyFilterStops(company as string | undefined);
        const cond = f ? and(eq(stops.code, code), f) : eq(stops.code, code);
        const [stop] = await db.select().from(stops).where(cond).limit(1);
        if (!stop) return new Response("Not found", { status: 404 });
        return {
            ...stop,
            name: stop.customName || stop.name,
            latitude: stop.customLatitude !== null && stop.customLatitude !== undefined ? stop.customLatitude : stop.latitude,
            longitude: stop.customLongitude !== null && stop.customLongitude !== undefined ? stop.customLongitude : stop.longitude,
        };
    })
    .get("/api/stops/:code/timetable", async ({ params: { code }, query: { line } }) => {
        if (!line) return { supported: false, error: "Se requiere la línea" };
        const [stop] = await db.select({ company: stops.company }).from(stops).where(eq(stops.code, code)).limit(1);
        if (!stop) return { supported: false, error: "Parada no encontrada" };
        const provider = getProvider(stop.company);
        const getTt = (provider as any)?.getTimetable;
        if (typeof getTt !== "function") return { supported: false };
        const tt = await getTt.call(provider, code, line);
        return {
            supported: true,
            now: Date.now(),
            data: tt ? { laborables: tt.laborables, sabado: tt.sabado, domingo: tt.domingo } : null,
        };
    })
    .get("/api/stops/:code/coordinates", async ({ params: { code } }) => {
        const found = stopsCoordinates.find((s) => s.code === code);
        if (!found) return new Response("Not found", { status: 404 });
        return found.coordinates;
    })
    .get("/api/stops/:code/lines", async ({ params: { code } }) => {
        const normalized = String(parseInt(code, 10));
        return stopLines.get(normalized) || [];
    })
    .get("/api/vehicles", async () => {
        let positions = cache.get("vehiclePositions");
        if (!positions) {
            positions = await db
                .select()
                .from(vehiclePositions)
                .orderBy(sql`created_at DESC`)
                .limit(200);
            cache.set("vehiclePositions", positions, 15_000);
        }
        return positions;
    })
    .get("/api/vehicles/:lineCode", async ({ params: { lineCode } }) => {
        const positions = await db
            .select()
            .from(vehiclePositions)
            .where(eq(vehiclePositions.lineCode, lineCode))
            .orderBy(sql`created_at DESC`)
            .limit(50);
        return positions;
    })
    .get("/api/fares", async () => {
        return db.select().from(fares);
    })
    .get("/api/fares/:code", async ({ params: { code } }) => {
        const [fare] = await db.select().from(fares).where(eq(fares.code, code)).limit(1);
        if (!fare) return new Response("Not found", { status: 404 });

        const prices = await db
            .select()
            .from(farePrices)
            .where(eq(farePrices.fareCode, code));

        return { ...fare, prices };
    })
    .get("/api/lines/:code/stops", async ({ params: { code } }) => {
        // Try Bizkaibus JSON files first
        const filePath = join(LINES_DATA_DIR, `${code}.json`);
        if (existsSync(filePath)) {
            const data = JSON.parse(readFileSync(filePath, "utf-8"));
            data.company = "bizkaibus";
            return data;
        }
        // Fall back to DB line_stops + stops (used by Bilbobus and other providers)
        const stopRows = await db
            .select({
                code: stops.code,
                name: stops.name,
                customName: stops.customName,
                latitude: stops.latitude,
                longitude: stops.longitude,
                customLatitude: stops.customLatitude,
                customLongitude: stops.customLongitude,
                orderIndex: lineStops.orderIndex,
                direction: lineStops.direction,
            })
            .from(lineStops)
            .leftJoin(stops, eq(stops.code, lineStops.stopCode))
            .where(eq(lineStops.lineCode, code))
            .orderBy(lineStops.orderIndex);
        if (!stopRows.length) return new Response("Not found", { status: 404 });
        function dedupeStops(rows: typeof stopRows) {
            const seen = new Set<string>();
            return rows.filter((r) => {
                const key = r.code;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            }).map((r) => {
                const lat = r.customLatitude ?? r.latitude;
                const lon = r.customLongitude ?? r.longitude;
                return {
                    code: r.code, name: r.customName || r.name, coordinates: lat && lon ? { latitude: Number(lat), longitude: Number(lon) } : undefined,
                };
            });
        }
        const paradasIda = dedupeStops(stopRows.filter((r) => r.direction === "ida"));
        const paradasVuelta = dedupeStops(stopRows.filter((r) => r.direction !== "ida"));
        // Fetch line name and company from DB for non-Bizkaibus lines
        let name = code;
        let company = "";
        try {
            const [lineInfo] = await db.select({ description: lines.description, company: lines.company }).from(lines).where(eq(lines.code, code)).limit(1);
            if (lineInfo?.description) name = lineInfo.description;
            if (lineInfo?.company) company = lineInfo.company;
        } catch {}
        return { code, name, company, paradasIda, paradasVuelta };
    })
    .get("/api/stops/:code/coordinates", async ({ params: { code } }) => {
        const found = stopsCoordinates.find((s) => s.code === code);
        if (!found) return new Response("Not found", { status: 404 });
        return found.coordinates;
    })
    .get("/api/alerts", async ({ query }) => {
        const alerts = cache.get("serviceAlerts");
        if (!alerts) return [];
        const lang = resolveLang(query.lang as string);
        return (alerts as any[]).map((a) => ({
            ...a,
            description: localizedDescription(a, lang),
        }));
    })
    .get("/api/alerts/:lineCode", async ({ params: { lineCode }, query }) => {
        const alerts = cache.get("serviceAlerts") as Array<{ affectedLines: string[] }> | null;
        if (!alerts) return [];
        const lang = resolveLang(query.lang as string);
        return alerts
            .filter((a) => a.affectedLines.includes(lineCode))
            .map((a) => ({
                ...a,
                description: localizedDescription(a as any, lang),
            }));
    })
    .get("/api/notices", async () => {
        const now = new Date();
        const activeNotices = await db.select().from(notices)
            .where(
                and(
                    eq(notices.active, true),
                    lte(notices.startDate, now),
                    or(isNull(notices.endDate), gte(notices.endDate, now)),
                )
            )
            .orderBy(sql`${notices.createdAt} desc`);
        return activeNotices;
    })
    .get("/api/trip-updates", async () => {
        const updates = cache.get("tripUpdates");
        if (!updates) return [];
        return updates;
    })
    .get("/api/trip-updates/:lineCode", async ({ params: { lineCode } }) => {
        const updates = cache.get("tripUpdates") as Array<{ lineCode: string }> | null;
        if (!updates) return [];
        return updates.filter((u) => u.lineCode === lineCode);
    })
    .get("/api/lines/:code/route", async ({ params: { code } }) => {
        // Try Bizkaibus line JSON files first
        const filePath = join(LINES_DATA_DIR, `${code}.json`);
        if (existsSync(filePath)) {
            const data = JSON.parse(readFileSync(filePath, "utf-8"));
            return {
                code: data.code,
                name: data.name,
                routeIda: data.routeIda || null,
                routeVuelta: data.routeVuelta || null,
            };
        }
        // Try provider route geometries generated from GTFS shapes (routes-{provider}/all.json)
        const routesDir = join(process.cwd(), "src", "data");
        if (existsSync(routesDir)) {
            const routeFiles = readdirSync(routesDir).filter((f) => f.startsWith("routes-") && f !== "routes" && f !== "routes-bilbobus" && f !== "routes-metro");
            for (const f of routeFiles) {
                const allRoutesPath = join(routesDir, f, "all.json");
                if (!existsSync(allRoutesPath)) continue;
                const allRoutes = JSON.parse(readFileSync(allRoutesPath, "utf-8"));
                const line = allRoutes[code];
                if (line) return {
                    code, name: code,
                    routeIda: line.routeIda ? { coordinates: line.routeIda, routeName: code + " Ida", type: "Principal" } : null,
                    routeVuelta: line.routeVuelta ? { coordinates: line.routeVuelta, routeName: code + " Vuelta", type: "Principal" } : null,
                };
            }
        }
        // Try Bilbobus route geometries from shapes
        const bbRoutesPath = join(process.cwd(), "src", "data", "routes-bilbobus", "all.json");
        if (existsSync(bbRoutesPath)) {
            const allRoutes = JSON.parse(readFileSync(bbRoutesPath, "utf-8"));
            const line = allRoutes[code];
            if (line) return {
                code, name: code,
                routeIda: line.routeIda ? { coordinates: line.routeIda, routeName: code + " Ida", type: "Principal" } : null,
                routeVuelta: line.routeVuelta ? { coordinates: line.routeVuelta, routeName: code + " Vuelta", type: "Principal" } : null,
            };
        }
        // Try Metro route geometries
        const metroRoutesPath = join(process.cwd(), "src", "data", "routes-metro", "all.json");
        if (existsSync(metroRoutesPath)) {
            const allRoutes = JSON.parse(readFileSync(metroRoutesPath, "utf-8"));
            const line = allRoutes[code];
            if (line) return {
                code, name: code,
                routeIda: line.routeIda ? { coordinates: line.routeIda, routeName: code + " Ida", type: "Principal" } : null,
                routeVuelta: line.routeVuelta ? { coordinates: line.routeVuelta, routeName: code + " Vuelta", type: "Principal" } : null,
            };
        }
        return { code, name: code, routeIda: null, routeVuelta: null };
    })
    .get("/api/admin/sync", async ({ query: { target = "all", company } }) => {
        logger.info({ target, company }, "Manual sync triggered");
        if (company) {
            const provider = getProvider(company);
            if (!provider) return { error: `Unknown provider: ${company}` };
            if (target === "lines") await provider.syncLines();
            else if (target === "stops") await provider.syncStops();
            else if (target === "vehicles") await provider.syncVehiclePositions();
            else if (target === "alerts") await provider.syncAlerts();
            else {
                await provider.syncLines();
                await provider.syncStops();
                await provider.syncVehiclePositions();
                await provider.syncAlerts();
            }
        } else {
            if (target === "vehicles") await syncVehiclePositions();
            else if (target === "alerts") await syncAlerts();
            else if (target === "trips") await syncTripUpdates();
            else if (target === "stops") await syncStops();
            else {
                await syncAll();
                await syncVehiclePositions();
                await syncAlerts();
                await syncTripUpdates();
            }
        }
        logger.info({ target, company }, "Manual sync finished");
        return { success: true, target, company: company || "all" };
    });
