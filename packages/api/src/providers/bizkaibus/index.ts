import type { TransportProvider, ProviderStopTime } from "../types";
import * as api from "../../services/bizkaibus";
import { syncAll, syncVehiclePositions, syncAlerts, syncTripUpdates, syncStops } from "../../services/sync";
import { db } from "../../db";
import { lines } from "../../db/schema";
import { eq } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import AdmZip from "adm-zip";
import { buildTimetable, computeServiceDayTypes, parseTimetableCsv, DAY_TYPES, type DayType, type Timetable } from "../../services/timetable";

const GTFS_ZIP = "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/bizkaibus.zip";
const GTFS_TMPDIR = join(tmpdir(), "bizkaibus-gtfs");

let bizkaibusTimetable: Timetable | null = null;
let bizkaibusTimetablePromise: Promise<void> | null = null;

async function downloadAndParseBizkaibusGtfs(): Promise<string> {
    const tmpDir = GTFS_TMPDIR;
    if (existsSync(join(tmpDir, "stops.txt")) && existsSync(join(tmpDir, "calendar.txt"))) return tmpDir;
    if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(tmpDir, { recursive: true });
    const res = await fetch(GTFS_ZIP, { signal: AbortSignal.timeout(180_000) });
    if (!res.ok) throw new Error(`bizkaibus GTFS HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const zipPath = join(tmpDir, "bizkaibus.zip");
    writeFileSync(zipPath, buf);
    new AdmZip(zipPath).extractAllTo(tmpDir, true);
    return tmpDir;
}

/** Builds the full per-stop timetable from the cached/downloaded GTFS. */
function buildBizkaibusTimetable(dir: string): void {
    const tripsData = parseTimetableCsv(readFileSync(join(dir, "trips.txt"), "utf8"));
    const stopTimesData = parseTimetableCsv(readFileSync(join(dir, "stop_times.txt"), "utf8"));
    const routesData = parseTimetableCsv(readFileSync(join(dir, "routes.txt"), "utf8"));
    const calendarRows = parseTimetableCsv(readFileSync(join(dir, "calendar.txt"), "utf8"));
    const calendarDateRows = parseTimetableCsv(readFileSync(join(dir, "calendar_dates.txt"), "utf8"));
    const serviceDayTypes = computeServiceDayTypes(calendarRows, calendarDateRows);
    const routeToLine = new Map<string, string>();
    for (const r of routesData) if (r.route_short_name) routeToLine.set(r.route_id, r.route_short_name);
    bizkaibusTimetable = buildTimetable({
        trips: tripsData,
        stopTimes: stopTimesData,
        serviceDayTypes,
        resolveStop: (stopId) => stopId, // bizkaibus GTFS stop_id == app stop code
        resolveLine: (routeId) => routeToLine.get(routeId) || null,
    });
}

function ensureBizkaibusTimetable(): Promise<void> {
    if (bizkaibusTimetable) return Promise.resolve();
    if (!bizkaibusTimetablePromise) {
        bizkaibusTimetablePromise = (async () => {
            try {
                const dir = await downloadAndParseBizkaibusGtfs();
                buildBizkaibusTimetable(dir);
                logger.info({ stops: bizkaibusTimetable?.size }, "bizkaibus: timetable built (lazy)");
            } catch (e) {
                logger.warn(e as Error, "bizkaibus: lazy timetable build failed");
            } finally {
                bizkaibusTimetablePromise = null;
            }
        })();
    }
    return bizkaibusTimetablePromise;
}

// In-memory cache: line code → derived destination name (e.g., "62" → "Santurtzi")
const lineDestinyCache = new Map<string, string>();

async function resolveDestiny(lineCode: string): Promise<string> {
    const cached = lineDestinyCache.get(lineCode);
    if (cached !== undefined) return cached;
    try {
        const [row] = await db.select({ description: lines.description })
            .from(lines).where(eq(lines.code, lineCode)).limit(1);
        if (row?.description) {
            const parts = row.description.split(/\s*-\s*/).filter(Boolean);
            const dest = parts[parts.length - 1]?.trim() || row.description;
            lineDestinyCache.set(lineCode, dest);
            return dest;
        }
    } catch {}
    lineDestinyCache.set(lineCode, "");
    return "";
}

class BizkaibusProvider implements TransportProvider {
    id = "bizkaibus";
    name = "Bizkaibus";
    color = "#33995F";
    url = "bizkaia.eus";

    async syncLines(): Promise<void> {
        await syncAll();
    }

    async syncStops(): Promise<void> {
        await syncStops();
        try {
            const dir = await downloadAndParseBizkaibusGtfs();
            buildBizkaibusTimetable(dir);
            logger.info({ stops: bizkaibusTimetable?.size }, "bizkaibus: timetable built");
        } catch (e) {
            logger.warn(e as Error, "bizkaibus: failed to build timetable during sync");
        }
    }

    async syncVehiclePositions(): Promise<void> {
        await syncVehiclePositions();
    }

    async syncAlerts(): Promise<void> {
        await syncAlerts();
    }

    async syncTripUpdates(): Promise<void> {
        await syncTripUpdates();
    }

    async getTimetable(stopCode: string, line: string): Promise<Record<"laborables" | "sabado" | "domingo", number[]> | null> {
        await ensureBizkaibusTimetable();
        if (!bizkaibusTimetable) {
            logger.warn("bizkaibus: timetable not available");
            return null;
        }
        const byLine = bizkaibusTimetable.get(stopCode);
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
        stopCode = stopCode.padStart(4, "0");
        const url = `https://apli.bizkaia.net/APPS/DANOK/TQWS/TQ.ASMX/GetPasoParadaMobile_JSON?callback=jsonp&strLinea=*&strParada=${stopCode}`;
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
            const text = await res.text();
            const jsonMatch = text.match(/\{.*\}/);
            if (!jsonMatch) return [];
            const parsed = JSON.parse(jsonMatch[0].replace(/'/g, '"'));
            if (parsed.STATUS !== "OK") return [];
            const xml = parsed.Resultado as string;
            const pasoMatch = xml.match(/<PasoParada>([\s\S]*?)<\/PasoParada>/g);
            if (!pasoMatch) return [];
            const result: ProviderStopTime[] = [];
            for (const block of pasoMatch) {
                const e1 = block.match(/<e1><minutos>(\d+)<\/minutos>.*?<\/e1>/);
                const e2 = block.match(/<e2><minutos>(\d+)<\/minutos>.*?<\/e2>/);
                const ruta = block.match(/<ruta>([^<]*)<\/ruta>/);
                const linea = block.match(/<linea>([^<]*)<\/linea>/);
                if (e1 || e2) {
                    result.push({
                        minutes: [e1 ? parseInt(e1[1]) : 0, e2 ? parseInt(e2[1]) : 0],
                        destiny: ruta ? ruta[1] : "",
                        line: linea ? linea[1] : "",
                    });
                }
            }
            // When the API returns the line number as the route name (e.g., "62" instead of "Bilbao - Santurtzi"),
            // derive a proper destination from the line's static description in the DB.
            for (const item of result) {
                if (!item.destiny || item.destiny === item.line) {
                    const resolved = await resolveDestiny(item.line);
                    if (resolved) item.destiny = resolved;
                }
            }
            return result;
        } catch {
            return [];
        }
    }
}

export const bizkaibusProvider = new BizkaibusProvider();
