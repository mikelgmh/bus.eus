import type { TransportProvider, ProviderStopTime, ProviderVehiclePosition, ProviderAlert } from "./types";
import { XMLParser } from "fast-xml-parser";
import AdmZip from "adm-zip";
import { db } from "../db";
import { lines, operators, stops, lineStops, vehiclePositions } from "../db/schema";
import { eq, and, sql, inArray, notInArray } from "drizzle-orm";
import { logger } from "../lib/logger";
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { buildTimetable, computeServiceDayTypes, parseTimetableCsv, DAY_TYPES, type DayType, type Timetable } from "../services/timetable";

const FETCH_TIMEOUT = 120_000;
const ONE_DAY_MS = 86_400_000;

export interface CtbUrbanConfig {
    id: string;
    name: string;
    color: string;
    url: string;
    gtfsZipUrl: string;
    siriVehiclePositionsUrl: string;
    siriAlertsUrl: string;
    /** Map a GTFS route row to the app line code (must be globally unique). */
    resolveLine: (route: Record<string, string>) => { code: string; description: string };
    /** Map a GTFS stop row to the app stop code (must be globally unique). */
    resolveStop: (stop: Record<string, string>, taken: Set<string>) => string;
}

const siriParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
    isArray: (name) =>
        ["VehicleActivity", "PtSituationElement", "Summary", "Description", "AffectedVehicleJourney"].includes(name),
});

export function parseCsvLine(line: string, delimiter: string): string[] {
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

export function detectDelimiter(header: string): string {
    const semicolons = (header.match(/;/g) || []).length;
    const commas = (header.match(/,/g) || []).length;
    return semicolons >= commas ? ";" : ",";
}

export function readCsv(path: string): Array<Record<string, string>> {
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

/** Deterministic DJB2 hash → a compact numeric string (used for name-coded stops). */
export function hashName(name: string, salt = 0): string {
    let h = 5381;
    const s = salt === 0 ? name : `${name}:${salt}`;
    for (let i = 0; i < s.length; i++) {
        h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    }
    return String(h % 1_000_000);
}

/**
 * Builds a compact, globally-unique stop code `{prefix}:{id}`.
 * - Numeric stop_ids are kept as-is (readable and short).
 * - Name-based stop_ids are hashed (with collision resolution) so codes always
 *   fit within the `varchar(20)` stop code column.
 */
export function hashStopCode(prefix: string, stop: Record<string, string>, taken: Set<string>): string {
    const name = stop.stop_id || stop.stop_name || "";
    if (/^\d+$/.test(name)) {
        const code = `${prefix}:${name}`;
        if (!taken.has(code)) return code;
    }
    let salt = 0;
    let code = `${prefix}:${hashName(name, salt)}`;
    while (taken.has(code)) {
        salt++;
        code = `${prefix}:${hashName(name, salt)}`;
    }
    return code;
}

/** Normalizes GTFS route_long_name like "Linea 1 Santa Marina-Metro" or "2 Linea" → "Línea 1 Santa Marina-Metro". */
export function cleanLineDescription(raw: string): string {
    const desc = (raw || "").trim();
    if (!desc) return "";
    return desc
        .replace(/^Linea\s+/, "Línea ")
        .replace(/^(\d+)\s*Linea/i, "Línea $1")
        .replace(/^Línea\s+/, "Línea ")
        .trim();
}

function normalizeArrivalSecs(time: string): number | null {
    const parts = (time || "").split(":");
    if (parts.length < 2) return null;
    let secs = parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + (parseInt(parts[2]) || 0);
    if (!isFinite(secs)) return null;
    if (secs >= 86400) secs -= 86400;
    return secs;
}

export class CtbUrbanProvider implements TransportProvider {
    id: string;
    name: string;
    color: string;
    url: string;

    private readonly gtfsZipUrl: string;
    private readonly siriVehiclePositionsUrl: string;
    private readonly siriAlertsUrl: string;
    private readonly resolveLine: CtbUrbanConfig["resolveLine"];
    private readonly resolveStop: CtbUrbanConfig["resolveStop"];

    private gtfsSchedule: Map<string, Array<{ lineCode: string; arrivalSeconds: number }>> | null = null;
    private timetable: Timetable | null = null;
    private timetablePromise: Promise<void> | null = null;
    private lineDestinyCache = new Map<string, string>();

    constructor(config: CtbUrbanConfig) {
        this.id = config.id;
        this.name = config.name;
        this.color = config.color;
        this.url = config.url;
        this.gtfsZipUrl = config.gtfsZipUrl;
        this.siriVehiclePositionsUrl = config.siriVehiclePositionsUrl;
        this.siriAlertsUrl = config.siriAlertsUrl;
        this.resolveLine = config.resolveLine;
        this.resolveStop = config.resolveStop;
    }

    /** @internal used in tests to reset caches between runs */
    _resetCache() {
        this.gtfsSchedule = null;
        this.timetable = null;
        this.lineDestinyCache.clear();
    }

    private get tmpDir(): string {
        return join(tmpdir(), `${this.id}-gtfs`);
    }

    private get lastSyncFile(): string {
        return join(this.tmpDir, ".lastsync");
    }

    private hasFreshCache(): boolean {
        try {
            if (!existsSync(this.lastSyncFile)) return false;
            const ts = parseInt(readFileSync(this.lastSyncFile, "utf8").trim(), 10);
            if (isNaN(ts)) return false;
            return Date.now() - ts < ONE_DAY_MS;
        } catch {
            return false;
        }
    }

    private async downloadAndParseGtfs(): Promise<string> {
        const dir = this.tmpDir;
        if (this.hasFreshCache() && existsSync(join(dir, "routes.txt"))) {
            return dir;
        }
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });

        const res = await fetch(this.gtfsZipUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
        if (!res.ok) throw new Error(`${this.id}: GTFS HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        const zipPath = join(dir, `${this.id}.zip`);
        writeFileSync(zipPath, buf);
        new AdmZip(zipPath).extractAllTo(dir, true);
        writeFileSync(this.lastSyncFile, String(Date.now()));
        return dir;
    }

    /** Build a stable stop_id → app stop code mapping (dedupes hashes). */
    private buildStopCodeMap(stopsData: Array<Record<string, string>>): Map<string, string> {
        const map = new Map<string, string>();
        const taken = new Set<string>();
        for (const s of stopsData) {
            const id = s.stop_id || "";
            if (!id) continue;
            const code = this.resolveStop(s, taken);
            if (code && !taken.has(code)) {
                taken.add(code);
                map.set(id, code);
            }
        }
        return map;
    }

    private buildLineCodeMap(routesData: Array<Record<string, string>>): Map<string, string> {
        const map = new Map<string, string>();
        for (const r of routesData) {
            const { code } = this.resolveLine(r);
            if (code) map.set(r.route_id, code);
        }
        return map;
    }

    private buildGtfsSchedule(dir: string, stopCodeByStopId: Map<string, string>, routeToLine: Map<string, string>): Map<string, Array<{ lineCode: string; arrivalSeconds: number }>> {
        const tripsData = readCsv(join(dir, "trips.txt"));
        const stopTimesData = readCsv(join(dir, "stop_times.txt"));
        const tripRoute = new Map<string, string>();
        for (const t of tripsData) tripRoute.set(t.trip_id, t.route_id);

        const schedule = new Map<string, Array<{ lineCode: string; arrivalSeconds: number }>>();
        for (const st of stopTimesData) {
            const routeId = tripRoute.get(st.trip_id);
            if (!routeId) continue;
            const lineCode = routeToLine.get(routeId);
            if (!lineCode) continue;
            const stopCode = stopCodeByStopId.get(st.stop_id);
            if (!stopCode) continue;
            const secs = normalizeArrivalSecs(st.arrival_time);
            if (secs == null) continue;
            if (!schedule.has(stopCode)) schedule.set(stopCode, []);
            schedule.get(stopCode)!.push({ lineCode, arrivalSeconds: secs });
        }
        return schedule;
    }

    private buildTimetableFromDir(dir: string): Timetable {
        const stopsData = readCsv(join(dir, "stops.txt"));
        const routesData = readCsv(join(dir, "routes.txt"));
        const tripsData = readCsv(join(dir, "trips.txt"));
        const stopTimesData = readCsv(join(dir, "stop_times.txt"));

        const stopCodeByStopId = this.buildStopCodeMap(stopsData);
        const routeToLine = new Map<string, string>();
        for (const r of routesData) {
            const { code } = this.resolveLine(r);
            if (code) routeToLine.set(r.route_id, code);
        }
        const calendarRows = parseTimetableCsv(readFileSync(join(dir, "calendar.txt"), "utf8"));
        const calendarDateRows = parseTimetableCsv(readFileSync(join(dir, "calendar_dates.txt"), "utf8"));
        const serviceDayTypes = computeServiceDayTypes(calendarRows, calendarDateRows);

        return buildTimetable({
            trips: tripsData,
            stopTimes: stopTimesData,
            serviceDayTypes,
            resolveStop: (stopId) => stopCodeByStopId.get(stopId) || null,
            resolveLine: (routeId) => routeToLine.get(routeId) || null,
        });
    }

    private ensureTimetable(): Promise<void> {
        if (this.timetable) return Promise.resolve();
        if (!this.timetablePromise) {
            this.timetablePromise = (async () => {
                try {
                    const dir = await this.downloadAndParseGtfs();
                    this.timetable = this.buildTimetableFromDir(dir);
                    logger.info({ stops: this.timetable.size }, "%s: timetable built", this.id);
                } catch (e) {
                    logger.warn(e as Error, "%s: lazy timetable build failed", this.id);
                } finally {
                    this.timetablePromise = null;
                }
            })();
        }
        return this.timetablePromise;
    }

    async getTimetable(stopCode: string, line: string): Promise<Record<DayType, number[]> | null> {
        await this.ensureTimetable();
        if (!this.timetable) {
            logger.warn("%s: timetable not available", this.id);
            return null;
        }
        const byLine = this.timetable.get(stopCode);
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

    async syncLines(): Promise<void> {
        try {
            const dir = await this.downloadAndParseGtfs();
            const routesData = readCsv(join(dir, "routes.txt"));
            if (!routesData.length) { logger.warn("%s: no routes found in GTFS", this.id); return; }

            await db.insert(operators).values({ code: this.id, name: this.name, company: this.id }).onConflictDoNothing();

            const seen = new Set<string>();
            for (const r of routesData) {
                const { code, description } = this.resolveLine(r);
                if (!code || seen.has(code)) continue;
                seen.add(code);
                await db.insert(lines).values({
                    code,
                    description,
                    operatorCode: this.id,
                    company: this.id,
                }).onConflictDoUpdate({
                    target: lines.code,
                    set: { description, operatorCode: this.id, company: this.id },
                });
            }
            const staleLines = await db.select({ code: lines.code }).from(lines)
                .where(and(eq(lines.company, this.id), notInArray(lines.code, [...seen])));
            if (staleLines.length) {
                await db.delete(lineStops).where(inArray(lineStops.lineCode, staleLines.map((s) => s.code)));
                await db.delete(lines).where(and(eq(lines.company, this.id), notInArray(lines.code, [...seen])));
                logger.info({ removed: staleLines.map((s) => s.code) }, "%s: removed stale lines", this.id);
            }
            logger.info({ count: routesData.length }, "%s: lines synced", this.id);
        } catch (e) {
            logger.error(e as Error, "%s: lines sync failed", this.id);
        }
    }

    async syncStops(): Promise<void> {
        try {
            const dir = await this.downloadAndParseGtfs();
            const stopsData = readCsv(join(dir, "stops.txt"));
            const routesData = readCsv(join(dir, "routes.txt"));
            const tripsData = readCsv(join(dir, "trips.txt"));
            const stopTimesData = readCsv(join(dir, "stop_times.txt"));

            const stopCodeByStopId = this.buildStopCodeMap(stopsData);
            const routeToLine = this.buildLineCodeMap(routesData);

            let inserted = 0;
            const syncedStopCodes = new Set<string>();
            for (const s of stopsData) {
                const code = stopCodeByStopId.get(s.stop_id);
                if (!code) continue;
                syncedStopCodes.add(code);
                try {
                    await db.insert(stops).values({
                        code,
                        name: s.stop_name || "Parada " + code,
                        municipality: null,
                        latitude: s.stop_lat || null,
                        longitude: s.stop_lon || null,
                        company: this.id,
                    }).onConflictDoUpdate({
                        target: stops.code,
                        set: { name: s.stop_name || "Parada " + code, latitude: s.stop_lat || null, longitude: s.stop_lon || null, company: this.id },
                    });
                    inserted++;
                } catch (e) { logger.error(e as Error, "%s: stop %s", this.id, code); }
            }
            logger.info({ total: stopsData.length, inserted }, "%s: stops synced", this.id);

            // line-stops: group by line + direction
            const routeToLineInfo = new Map<string, { code: string; description: string }>();
            for (const r of routesData) {
                const info = this.resolveLine(r);
                if (info.code) routeToLineInfo.set(r.route_id, info);
            }
            const tripInfo = new Map<string, { lineCode: string; direction: string }>();
            for (const t of tripsData) {
                const info = routeToLineInfo.get(t.route_id);
                if (!info) continue;
                const dir = String(t.direction_id || "0") === "1" ? "vuelta" : "ida";
                tripInfo.set(t.trip_id, { lineCode: info.code, direction: dir });
            }

            const lineStopOrder = new Map<string, Array<{ stopCode: string; order: number; direction: string }>>();
            for (const st of stopTimesData) {
                const info = tripInfo.get(st.trip_id);
                if (!info) continue;
                const stopCode = stopCodeByStopId.get(st.stop_id);
                if (!stopCode) continue;
                if (!lineStopOrder.has(info.lineCode)) lineStopOrder.set(info.lineCode, []);
                lineStopOrder.get(info.lineCode)!.push({ stopCode, order: parseInt(st.stop_sequence || "0", 10), direction: info.direction });
            }

            const allLineStops: Array<{ lineCode: string; stopCode: string; orderIndex: number; direction: string }> = [];
            for (const [lineCode, _stops] of lineStopOrder) {
                // Keep the first occurrence of each stop per direction, ordered by sequence
                const seenStops = new Map<string, Set<string>>();
                _stops.sort((a, b) => a.order - b.order);
                for (const s of _stops) {
                    if (!seenStops.has(s.direction)) seenStops.set(s.direction, new Set());
                    if (seenStops.get(s.direction)!.has(s.stopCode)) continue;
                    seenStops.get(s.direction)!.add(s.stopCode);
                    allLineStops.push({ lineCode, stopCode: s.stopCode, orderIndex: s.order, direction: s.direction });
                }
            }

            // Ensure referenced lines exist (syncLines may have failed)
            const lineCodes = new Set(allLineStops.map((ls) => ls.lineCode));
            const existingLines = await db.select({ code: lines.code }).from(lines).where(inArray(lines.code, Array.from(lineCodes)));
            const existingCodes = new Set(existingLines.map((l) => l.code));
            const missingCodes = Array.from(lineCodes).filter((c) => !existingCodes.has(c));
            if (missingCodes.length) {
                const routeMap = new Map<string, { code: string; description: string }>();
                for (const r of routesData) {
                    const info = this.resolveLine(r);
                    routeMap.set(r.route_id, info);
                }
                for (const code of missingCodes) {
                    const routeId = [...routeToLine.entries()].find(([, c]) => c === code)?.[0];
                    const info = routeId ? routeMap.get(routeId) : undefined;
                    await db.insert(lines).values({
                        code,
                        description: info?.description || code,
                        company: this.id,
                    }).onConflictDoNothing();
                }
                logger.info({ count: missingCodes.length }, "%s: inserted missing lines from GTFS", this.id);
            }

            let lineStopsInserted = 0;
            if (allLineStops.length) {
                await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${this.id})`);
                for (let i = 0; i < allLineStops.length; i += 500) {
                    await db.insert(lineStops).values(allLineStops.slice(i, i + 500));
                    lineStopsInserted += Math.min(500, allLineStops.length - i);
                }
            }
            logger.info({ lineStopsInserted }, "%s: line-stops synced", this.id);

            // Remove stale stops
            if (syncedStopCodes.size) {
                const keep = new Set(syncedStopCodes);
                const refs = await db.select({ code: lineStops.stopCode }).from(lineStops);
                for (const r of refs) keep.add(r.code);
                await db.delete(stops).where(and(eq(stops.company, this.id), notInArray(stops.code, [...keep])));
            }

            // Build GTFS schedule cache (fallback for fetchStopTimes)
            this.gtfsSchedule = this.buildGtfsSchedule(dir, stopCodeByStopId, routeToLine);

            // Build timetable
            try {
                this.timetable = this.buildTimetableFromDir(dir);
                logger.info({ stops: this.timetable.size }, "%s: timetable built", this.id);
            } catch (e) {
                logger.warn(e as Error, "%s: failed to build timetable", this.id);
            }

            // Save route geometries from shapes.txt
            try {
                this.saveRouteGeometries(dir, tripsData, routeToLine);
            } catch (e) {
                logger.warn(e as Error, "%s: failed to save route geometries", this.id);
            }
        } catch (e) {
            logger.error(e as Error, "%s: stops sync failed", this.id);
        }
    }

    private saveRouteGeometries(dir: string, tripsData: Array<Record<string, string>>, routeToLine: Map<string, string>): void {
        const shapesData = readCsv(join(dir, "shapes.txt"));
        if (!shapesData.length) return;
        const shapePoints = new Map<string, Array<{ lat: number; lon: number; seq: number }>>();
        for (const s of shapesData) {
            if (!s.shape_id) continue;
            if (!shapePoints.has(s.shape_id)) shapePoints.set(s.shape_id, []);
            shapePoints.get(s.shape_id)!.push({ lat: parseFloat(s.shape_pt_lat), lon: parseFloat(s.shape_pt_lon), seq: parseInt(s.shape_pt_sequence, 10) });
        }
        for (const pts of shapePoints.values()) pts.sort((a, b) => a.seq - b.seq);
        const shapeToLine = new Map<string, { lineCode: string; direction: string }>();
        for (const t of tripsData) {
            if (!t.shape_id) continue;
            const lineCode = routeToLine.get(t.route_id);
            if (!lineCode) continue;
            const dir = String(t.direction_id || "0") === "1" ? "vuelta" : "ida";
            if (!shapeToLine.has(t.shape_id)) shapeToLine.set(t.shape_id, { lineCode, direction: dir });
        }
        const routeGeoms: Record<string, { routeIda?: [number, number][]; routeVuelta?: [number, number][] }> = {};
        for (const [shapeId, info] of shapeToLine) {
            const pts = shapePoints.get(shapeId);
            if (!pts || pts.length < 2) continue;
            const coords: [number, number][] = pts.map((p) => [p.lat, p.lon]);
            if (!routeGeoms[info.lineCode]) routeGeoms[info.lineCode] = {};
            if (info.direction === "ida") routeGeoms[info.lineCode].routeIda = coords;
            else routeGeoms[info.lineCode].routeVuelta = coords;
        }
        const routesDir = join(process.cwd(), "src", "data", `routes-${this.id}`);
        mkdirSync(routesDir, { recursive: true });
        writeFileSync(join(routesDir, "all.json"), JSON.stringify(routeGeoms));
        logger.info({ lines: Object.keys(routeGeoms).length }, "%s: route geometries saved", this.id);
    }

    private async fetchXml(url: string): Promise<string | null> {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
            if (!res.ok) return null;
            return res.text();
        } catch (e) {
            logger.error(e as Error, "%s fetch error: %s", this.id, url);
            return null;
        }
    }

    async syncVehiclePositions(): Promise<void> {
        const xml = await this.fetchXml(this.siriVehiclePositionsUrl);
        if (!xml) return;
        try {
            const data = siriParser.parse(xml) as any;
            const activities = data?.Siri?.ServiceDelivery?.VehicleMonitoringDelivery?.VehicleActivity ?? [];
            const positions: ProviderVehiclePosition[] = activities.map((a: any) => {
                const journey = a.MonitoredVehicleJourney ?? {};
                const location = journey.VehicleLocation ?? {};
                const call = journey.MonitoredCall ?? {};
                const journeyRef = (journey.VehicleJourneyRef as string) ?? "";
                const lineRef = (journey.LineRef as string) ?? "";
                const lineCode = journeyRef.startsWith("trp_") ? journeyRef.split("_")[1] ?? "" : lineRef;
                return {
                    vehicleRef: (journey.VehicleRef as string) ?? "",
                    lineCode,
                    journeyRef,
                    longitude: location.Longitude ?? "",
                    latitude: location.Latitude ?? "",
                    stopPointRef: call.StopPointRef ?? null,
                    recordedAt: (a.RecordedAtTime as string) ?? "",
                    company: this.id,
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
                        recordedAt: new Date(p.recordedAt || Date.now()),
                        company: p.company,
                    }))
                );
            }
            logger.info({ count: positions.length }, "%s: vehicle positions synced", this.id);
        } catch (e) {
            logger.error(e as Error, "%s: vehicle positions parse failed", this.id);
        }
    }

    async syncAlerts(): Promise<void> {
        const xml = await this.fetchXml(this.siriAlertsUrl);
        if (!xml) return;
        try {
            const data = siriParser.parse(xml) as any;
            const situations = data?.Siri?.ServiceDelivery?.SituationExchangeDelivery?.Situations?.PtSituationElement ?? [];
            const alerts: ProviderAlert[] = situations.map((s: any) => {
                const validity = s.ValidityPeriod ?? {};
                const affects = s.Affects ?? {};
                const journeys = affects.VehicleJourneys?.AffectedVehicleJourney ?? [];
                const lines2 = (Array.isArray(journeys) ? journeys : [journeys]).map((j: any) => String(j.LineRef ?? "")).filter(Boolean);
                const sumArr = Array.isArray(s.Summary) ? s.Summary : [s.Summary];
                const descArr = Array.isArray(s.Description) ? s.Description : [s.Description];
                return {
                    startTime: validity.StartTime ?? "",
                    endTime: validity.EndTime ?? "",
                    summaryEs: sumArr.find((sm: any) => sm["@_xml:lang"] === "es")?.["#text"] ?? "",
                    summaryEu: sumArr.find((sm: any) => sm["@_xml:lang"] === "eu")?.["#text"] ?? "",
                    descriptionEs: descArr.find((d: any) => d["@_xml:lang"] === "es")?.["#text"] ?? "",
                    descriptionEu: descArr.find((d: any) => d["@_xml:lang"] === "eu")?.["#text"] ?? "",
                    affectedLines: lines2,
                    company: this.id,
                };
            });
            logger.info({ count: alerts.length }, "%s: alerts synced", this.id);
        } catch (e) {
            logger.error(e as Error, "%s: alerts parse failed", this.id);
        }
    }

    async syncTripUpdates(): Promise<void> {
        // These CTB urban services do not publish GTFS-RT trip updates
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        // Reuse the GTFS schedule (build it on demand if not synced yet)
        if (!this.gtfsSchedule) {
            try {
                const dir = await this.downloadAndParseGtfs();
                const stopsData = readCsv(join(dir, "stops.txt"));
                const routesData = readCsv(join(dir, "routes.txt"));
                const stopCodeByStopId = this.buildStopCodeMap(stopsData);
                const routeToLine = new Map<string, string>();
                for (const r of routesData) {
                    const { code: c } = this.resolveLine(r);
                    if (c) routeToLine.set(r.route_id, c);
                }
                this.gtfsSchedule = this.buildGtfsSchedule(dir, stopCodeByStopId, routeToLine);
            } catch (e) {
                logger.warn(e as Error, "%s: failed to build GTFS schedule on demand", this.id);
                return [];
            }
        }

        const entries = this.gtfsSchedule.get(stopCode);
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
            const nextIdx = distinct.findIndex((s) => s >= currentSecs);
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
                destiny: await this.resolveDestiny(lineCode),
            });
        }
        return results;
    }

    private async resolveDestiny(lineCode: string): Promise<string> {
        const cached = this.lineDestinyCache.get(lineCode);
        if (cached !== undefined) return cached;
        try {
            const [row] = await db.select({ description: lines.description }).from(lines).where(eq(lines.code, lineCode)).limit(1);
            if (row?.description) {
                const parts = row.description.split(/\s*-\s*/).filter(Boolean);
                const dest = parts[parts.length - 1]?.trim() || row.description;
                this.lineDestinyCache.set(lineCode, dest);
                return dest;
            }
        } catch {}
        this.lineDestinyCache.set(lineCode, lineCode);
        return lineCode;
    }
}
