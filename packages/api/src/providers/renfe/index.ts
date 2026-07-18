import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { readFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import AdmZip from "adm-zip";

const COMPANY = "renfe";
const NUCLEO_BILBAO = "60";
const GTFS_URL = "https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip";
const STATIONS_CSV = "https://ssl.renfe.com/ftransit/Fichero_estaciones/estaciones.csv";
const FLOTA_URL = "https://tiempo-real.renfe.com/renfe-visor/flota.json";
const FETCH_TIMEOUT = 120_000;

async function downloadGtfs(): Promise<string | null> {
    const tmpDir = join(tmpdir(), "renfe-gtfs");
    if (existsSync(tmpDir)) {
        const existing = readCsv(join(tmpDir, "routes.txt"));
        if (existing.length > 0) return tmpDir;
    }
    try {
        const res = await fetch(GTFS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
        if (!res.ok || !res.body) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });
        const zipPath = join(tmpDir, "gtfs.zip");
        writeFileSync(zipPath, buf);
        new AdmZip(zipPath).extractAllTo(tmpDir, true);
        return tmpDir;
    } catch (e) {
        logger.warn(e, "renfe: GTFS download failed");
        return null;
    }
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
        headers.forEach((h, i) => { obj[h.trim()] = (vals[i] ?? "").trim(); });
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

/** Normalize Renfe station codes: trim whitespace. Preserves leading zeros (e.g. "  05451" → "05451") */
function cleanCode(code: string): string {
    return code.trim();
}

class RenfeProvider implements TransportProvider {
    id = COMPANY;
    name = "Renfe Cercanías";

    async syncLines(): Promise<void> {
        try {
            await db.insert(operators).values({ code: COMPANY, name: "Renfe Cercanías", company: COMPANY }).onConflictDoNothing();
            await db.delete(lines).where(eq(lines.company, COMPANY));

            const dir = await downloadGtfs();
            const routes = readCsv(join(dir, "routes.txt"));

            // Filter routes for Bilbao nucleus (prefix "60") and extract unique line codes
            const bilboLines = new Map<string, string>(); // lineCode → description
            for (const r of routes) {
                const routeId = r.route_id || "";
                if (!routeId.startsWith(NUCLEO_BILBAO)) continue;
                const lineCode = (r.route_short_name || "").trim();
                if (!lineCode || lineCode.length > 3) continue;
                const desc = (r.route_long_name || "").trim();
                if (!bilboLines.has(lineCode) || desc.length > (bilboLines.get(lineCode) || "").length) {
                    bilboLines.set(lineCode, desc);
                }
            }

            for (const [code, desc] of bilboLines) {
                await db.insert(lines).values({
                    code,
                    description: desc || code,
                    operatorCode: COMPANY,
                    company: COMPANY,
                }).onConflictDoUpdate({
                    target: lines.code,
                    set: { description: desc || code, operatorCode: COMPANY, company: COMPANY },
                });
            }
            logger.info({ lines: bilboLines.size, codes: [...bilboLines.keys()] }, "renfe: lines synced");
            rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            logger.error(e, "renfe: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        try {
            // Download and parse stations CSV
            const res = await fetch(STATIONS_CSV, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const csvText = await res.text();

            // Parse header manually (semicolons, quoted)
            const lines_list = csvText.split("\n").map((l) => l.trim()).filter(Boolean);
            if (lines_list.length < 2) { logger.warn("renfe: empty stations CSV"); return; }
            const header = parseCsvLine(lines_list[0], ";");
            const codIdx = header.indexOf("CODIGO");
            const descIdx = header.indexOf("DESCRIPCION");
            const latIdx = header.indexOf("LATITUD");
            const lonIdx = header.indexOf("LONGITUD");
            const provIdx = header.indexOf("PROVINCIA");
            const cerIdx = header.indexOf("CERCANIAS");

            // Also get Bilbao station codes from GTFS
            const dir = await downloadGtfs();
            const gtfsStops = readCsv(join(dir, "stops.txt"));

            // Collect all station codes used by Bilbao Cercanías
            const tripsData = readCsv(join(dir, "trips.txt"));
            const stopTimesData = readCsv(join(dir, "stop_times.txt"));

            // Find trips for Bilbao nucleus
            const bilboTripIds = new Set<string>();
            const bilboRouteIds = new Set<string>();
            const routes = readCsv(join(dir, "routes.txt"));
            for (const r of routes) {
                if ((r.route_id || "").startsWith(NUCLEO_BILBAO)) {
                    bilboRouteIds.add(r.route_id);
                }
            }
            for (const t of tripsData) {
                if (bilboRouteIds.has(t.route_id)) {
                    bilboTripIds.add(t.trip_id);
                }
            }

            // Collect unique stop IDs from Bilbao trips (store both raw and cleaned)
            const bilboStopIds = new Set<string>();
            for (const st of stopTimesData) {
                if (bilboTripIds.has(st.trip_id)) {
                    bilboStopIds.add(st.stop_id);
                    bilboStopIds.add(cleanCode(st.stop_id));
                }
            }

            // Match GTFS stop_ids to CSV station codes
            const gtfsStopIdToCode = new Map<string, string>();
            for (const s of gtfsStops) {
                const sid = (s.stop_id || "").trim();
                const code = cleanCode(sid);
                if (bilboStopIds.has(sid)) {
                    gtfsStopIdToCode.set(sid, code);
                }
            }

            // Also get all station codes from flota.json nucleo 60
            try {
                const flotaRes = await fetch(`${FLOTA_URL}?v=${Date.now()}`, {
                    headers: { accept: "application/json" },
                    signal: AbortSignal.timeout(15000),
                });
                if (flotaRes.ok) {
                    const flotaData = await flotaRes.json() as any;
                    for (const t of (flotaData?.trenes ?? [])) {
                        if (t.nucleo === NUCLEO_BILBAO) {
                            for (const c of [t.codEstSig, t.codEstAct, t.codEstDest, t.codEstOrig]) {
                                if (c) { bilboStopIds.add(String(c)); bilboStopIds.add(cleanCode(String(c))); }
                            }
                        }
                    }
                }
            } catch { /* skip */ }

            // Now parse CSV and insert matching stations
            let inserted = 0;
            for (let i = 1; i < lines_list.length; i++) {
                const vals = parseCsvLine(lines_list[i], ";");
                const code = cleanCode(vals[codIdx] || "");
                if (!code || !bilboStopIds.has(code)) continue;

                const name = (vals[descIdx] || "").trim();
                const lat = (vals[latIdx] || "").trim().replace(/,/g, ".");
                const lon = (vals[lonIdx] || "").trim().replace(/,/g, ".");

                try {
                    await db.insert(stops).values({
                        code,
                        name: name || "Estación " + code,
                        municipality: null,
                        latitude: lat || null,
                        longitude: lon || null,
                        company: COMPANY,
                    }).onConflictDoUpdate({
                        target: stops.code,
                        set: { name: name || "Estación " + code, latitude: lat || null, longitude: lon || null, company: COMPANY },
                    });
                    inserted++;
                } catch (e) { logger.error(e, "renfe: stop %s", code); }
            }
            logger.info({ inserted, totalBilbo: bilboStopIds.size }, "renfe: stops synced");

            // Sync line-stops from GTFS
            await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);

            const routeToLine = new Map<string, string>();
            for (const r of routes) {
                if ((r.route_id || "").startsWith(NUCLEO_BILBAO)) {
                    const lc = (r.route_short_name || "").trim().replace(/\s/g, "");
                    if (lc && lc.length <= 3) {
                        routeToLine.set(r.route_id, lc);
                    }
                }
            }

            // Build trip → route_id lookup map for efficiency
            const tripRouteMap = new Map<string, string>();
            for (const t of tripsData) {
                tripRouteMap.set(t.trip_id, t.route_id);
            }

            const lineStopOrder = new Map<string, Array<{ stopCode: string; order: number }>>();
            for (const st of stopTimesData) {
                const tripId = st.trip_id;
                const routeId = tripRouteMap.get(tripId) || "";
                const lineCode = routeToLine.get(routeId);
                if (!lineCode) continue;
                const stopCode = cleanCode(st.stop_id || "");
                if (!stopCode) continue;
                if (!lineStopOrder.has(lineCode)) lineStopOrder.set(lineCode, []);
                lineStopOrder.get(lineCode)!.push({ stopCode, order: parseInt(st.stop_sequence || "0") });
            }

            let lineStopsInserted = 0;
            for (const [lineCode, _stops] of lineStopOrder) {
                _stops.sort((a, b) => a.order - b.order);
                const seen = new Set<string>();
                for (let i = 0; i < _stops.length; i++) {
                    if (seen.has(_stops[i].stopCode)) continue;
                    seen.add(_stops[i].stopCode);
                    await db.insert(lineStops).values({
                        lineCode, stopCode: _stops[i].stopCode, orderIndex: i, direction: "ida",
                    }).onConflictDoNothing();
                    lineStopsInserted++;
                }
            }
            logger.info({ lineStopsInserted }, "renfe: line-stops synced");

            rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            logger.error(e, "renfe: stops sync failed");
        }
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        try {
            const res = await fetch(`${FLOTA_URL}?v=${Date.now()}`, {
                headers: { accept: "application/json" },
                signal: AbortSignal.timeout(15000),
            });
            if (!res.ok) return [];
            const data = await res.json() as any;
            const now = Date.now();

            // Filter trains for Bilbao nucleus that are approaching this stop
            const results: ProviderStopTime[] = [];
            const seenLines = new Set<string>();

            for (const t of (data?.trenes ?? [])) {
                if (t.nucleo !== NUCLEO_BILBAO) continue;
                if (String(t.codEstSig) !== stopCode && String(t.codEstAct) !== stopCode) continue;

                const line = (t.codLinea || "").trim();
                if (!line) continue;

                let minutes: number;
                if (t.horaLlegadaSigEst) {
                    const arrival = new Date(t.horaLlegadaSigEst).getTime();
                    minutes = Math.max(0, Math.round((arrival - now) / 60000));
                } else {
                    minutes = Math.max(0, parseInt(t.retrasoMin || "0"));
                }

                const key = line;
                if (seenLines.has(key)) continue;
                seenLines.add(key);

                // Get destination station name
                let destiny = t.codEstDest || "";
                try {
                    const [destStop] = await db.select({ name: stops.name }).from(stops).where(eq(stops.code, cleanCode(destiny))).limit(1);
                    if (destStop?.name) destiny = destStop.name;
                } catch { /* ignore */ }

                results.push({ minutes: [minutes, 0], destiny, line });
            }

            // Sort by minutes
            results.sort((a, b) => a.minutes[0] - b.minutes[0]);
            // Show next 2 trains per line
            const perLine = new Map<string, number>();
            return results.filter((r) => {
                const count = perLine.get(r.line) || 0;
                if (count >= 2) return false;
                perLine.set(r.line, count + 1);
                return true;
            });
        } catch (e) {
            logger.warn(e, "renfe: fetchStopTimes failed");
            return [];
        }
    }

    async syncVehiclePositions(): Promise<void> {}
    async syncAlerts(): Promise<void> {}
    async syncTripUpdates(): Promise<void> {}
}

export const renfeProvider = new RenfeProvider();