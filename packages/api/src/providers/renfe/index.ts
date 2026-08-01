import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, and, sql, notInArray, inArray } from "drizzle-orm";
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
const EPE_API = "https://epe.api.renfe.es/epe/catalogo-pro/hcr-cercanias-middleware";
const EPE_CLIENT_ID = "34a20f347a218faa2781152e1d5b1d8a";
const FETCH_TIMEOUT = 120_000;

const epeHeaders = {
    accept: "application/json",
    "x-ibm-client-id": EPE_CLIENT_ID,
    Referer: "https://www.renfe.com/",
};

async function downloadGtfs(): Promise<string | null> {
    const tmpDir = join(tmpdir(), "renfe-gtfs");
    // Always clean and re-download to avoid stale/corrupt data
    if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    try {
        const res = await fetch(GTFS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
        if (!res.ok || !res.body) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        mkdirSync(tmpDir, { recursive: true });
        const zipPath = join(tmpDir, "gtfs.zip");
        writeFileSync(zipPath, buf);
        try {
            new AdmZip(zipPath).extractAllTo(tmpDir, true);
        } catch {
            // adm-zip chmod may fail on Windows for some files; try with overwrite=false
            new AdmZip(zipPath).extractAllTo(tmpDir, false);
        }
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

/**
 * Returns the UTC offset in minutes for a given IANA timezone at a given Date.
 * e.g. for Europe/Madrid in summer → 120 (CEST = UTC+2).
 */
function getTzOffset(tz: string, date: Date): number {
    const tzDate = new Date(date.toLocaleString("sv", { timeZone: tz }).replace(" ", "T") + "Z");
    const utcDate = new Date(date.toLocaleString("sv", { timeZone: "UTC" }).replace(" ", "T") + "Z");
    return Math.round((tzDate.getTime() - utcDate.getTime()) / 60000);
}

class RenfeProvider implements TransportProvider {
    id = COMPANY;
    name = "Renfe Cercanías";
    color = "#6a4c93";
    url = "renfe.com";

    async syncLines(): Promise<void> {
        try {
            await db.insert(operators).values({ code: COMPANY, name: "Renfe Cercanías", company: COMPANY }).onConflictDoNothing();

            const dir = await downloadGtfs();
            if (!dir) { logger.warn("renfe: no GTFS, cannot sync lines"); return; }
            const routes = readCsv(join(dir, "routes.txt"));

            // Filter routes for Bilbao nucleus (prefix "60") and extract unique line codes
            const bilboLines = new Map<string, string>();
            for (const r of routes) {
                const routeId = r.route_id || "";
                if (!routeId.startsWith(NUCLEO_BILBAO)) continue;
                const lineCode = (r.route_short_name || "").trim();
                if (!lineCode || lineCode.length > 3) continue;
                const desc = (r.route_long_name || "").trim().replace(/\s+/g, " ");
                if (!bilboLines.has(lineCode) || desc.length > (bilboLines.get(lineCode) || "").length) {
                    bilboLines.set(lineCode, desc);
                }
            }

            const synced = [...bilboLines.keys()];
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
            // Remove lines that no longer exist (preserving custom overrides of surviving lines)
            if (synced.length) {
                const staleLines = await db.select({ code: lines.code }).from(lines)
                    .where(and(eq(lines.company, COMPANY), notInArray(lines.code, synced)));
                if (staleLines.length) {
                    await db.delete(lineStops).where(inArray(lineStops.lineCode, staleLines.map((s) => s.code)));
                    await db.delete(lines).where(and(eq(lines.company, COMPANY), notInArray(lines.code, synced)));
                }
            }
            logger.info({ lines: bilboLines.size, codes: synced }, "renfe: lines synced");
            rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            logger.error(e, "renfe: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        try {
            // Step 1: Download stations CSV (lightweight, always try)
            const res = await fetch(STATIONS_CSV, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const csvText = await res.text();
            const lines_list = csvText.split("\n").map((l) => l.trim()).filter(Boolean);
            if (lines_list.length < 2) { logger.warn("renfe: empty stations CSV"); return; }
            const header = parseCsvLine(lines_list[0], ";");
            const codIdx = header.indexOf("CODIGO");
            const descIdx = header.indexOf("DESCRIPCION");
            const latIdx = header.indexOf("LATITUD");
            const lonIdx = header.indexOf("LONGITUD");

            // Step 2: Collect Bilbao station codes from GTGS and flota.json
            const bilboStopIds = new Set<string>();
            let dir: string | null = null;

            try {
                dir = await downloadGtfs();
            } catch (e) {
                logger.warn(e, "renfe: GTFS download failed, will use flota.json for station codes");
            }

            if (dir) {
                const tripsData = readCsv(join(dir, "trips.txt"));
                const stopTimesData = readCsv(join(dir, "stop_times.txt"));
                const routes = readCsv(join(dir, "routes.txt"));

                const bilboTripIds = new Set<string>();
                const bilboRouteIds = new Set<string>();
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
                for (const st of stopTimesData) {
                    if (bilboTripIds.has(st.trip_id)) {
                        bilboStopIds.add(st.stop_id);
                        bilboStopIds.add(cleanCode(st.stop_id));
                    }
                }

                // Sync line-stops from GTFS (only if we have GTFS data)
                try {
                    await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);

                    // Build route_id → { lineCode, direction } mapping
                    // Direction determined by route_id sequence number parity:
                    //   odd  → "ida" (e.g., 60T0001C1 → Abando→Santurtzi)
                    //   even → "vuelta" (e.g., 60T0002C1 → Santurtzi→Abando)
                    const routeInfo = new Map<string, { lineCode: string; direction: string }>();
                    for (const r of routes) {
                        const rid = r.route_id || "";
                        if (!rid.startsWith(NUCLEO_BILBAO)) continue;
                        const lc = (r.route_short_name || "").trim().replace(/\s/g, "");
                        if (!lc || lc.length > 3) continue;
                        // Extract sequence number (e.g., "0001" from "60T0001C1")
                        const seqMatch = rid.match(/T(\d+)/);
                        const seqNum = seqMatch ? parseInt(seqMatch[1], 10) : 0;
                        const dir = seqNum % 2 === 1 ? "ida" : "vuelta";
                        routeInfo.set(rid, { lineCode: lc, direction: dir });
                    }

                    const tripRouteMap = new Map<string, string>();
                    for (const t of tripsData) tripRouteMap.set(t.trip_id, t.route_id);

                    const lineStopOrder = new Map<string, Array<{ stopCode: string; order: number; direction: string }>>();
                    for (const st of stopTimesData) {
                        const routeId = tripRouteMap.get(st.trip_id) || "";
                        const info = routeInfo.get(routeId);
                        if (!info) continue;
                        const sc = cleanCode(st.stop_id || "");
                        if (!sc) continue;
                        const key = `${info.lineCode}:${info.direction}`;
                        if (!lineStopOrder.has(key)) lineStopOrder.set(key, []);
                        lineStopOrder.get(key)!.push({ stopCode: sc, order: parseInt(st.stop_sequence || "0"), direction: info.direction });
                    }

                    let lsInserted = 0;
                    for (const [key, _stops] of lineStopOrder) {
                        _stops.sort((a, b) => a.order - b.order);
                        const seen = new Set<string>();
                        const dir = _stops[0]?.direction || "ida";
                        const [lc] = key.split(":");
                        for (let i = 0; i < _stops.length; i++) {
                            if (seen.has(_stops[i].stopCode)) continue;
                            seen.add(_stops[i].stopCode);
                            await db.insert(lineStops).values({
                                lineCode: lc, stopCode: _stops[i].stopCode, orderIndex: i, direction: dir,
                            }).onConflictDoNothing();
                            lsInserted++;
                        }
                    }
                    logger.info({ lineStopsInserted: lsInserted }, "renfe: line-stops synced");
                } catch (e) {
                    logger.warn(e, "renfe: line-stops sync failed");
                }
            }

            // Step 3: Add station codes from flota.json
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

            // Step 4: Insert matching stations from CSV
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
                        code, name: name || "Estación " + code, municipality: null,
                        latitude: lat || null, longitude: lon || null, company: COMPANY,
                    }).onConflictDoUpdate({
                        target: stops.code,
                        set: { name: name || "Estación " + code, latitude: lat || null, longitude: lon || null, company: COMPANY },
                    });
                    inserted++;
                } catch (e) { logger.error(e, "renfe: stop %s", code); }
            }

            // Step 5: Insert any remaining Bilbao GTFS stops not in CSV (entrances, platforms)
            if (dir) {
                const gtfsStops = readCsv(join(dir, "stops.txt"));
                for (const s of gtfsStops) {
                    const sid = (s.stop_id || "").trim();
                    if (!bilboStopIds.has(sid) && !bilboStopIds.has(cleanCode(sid))) continue;
                    const code = cleanCode(sid);
                    // Skip if already inserted from CSV
                    const exists = await db.select({ count: sql<number>`count(*)` }).from(stops)
                        .where(and(eq(stops.code, code), eq(stops.company, COMPANY)));
                    if (Number(exists[0]?.count ?? 0) > 0) continue;
                    const name = (s.stop_name || "").trim();
                    const lat = (s.stop_lat || "").trim();
                    const lon = (s.stop_lon || "").trim();
                    try {
                        await db.insert(stops).values({
                            code, name: name || "Estación " + code, municipality: null,
                            latitude: lat || null, longitude: lon || null, company: COMPANY,
                        }).onConflictDoUpdate({
                            target: stops.code,
                            set: { name: name || "Estación " + code, latitude: lat || null, longitude: lon || null, company: COMPANY },
                        });
                        inserted++;
                    } catch (e) { logger.error(e, "renfe: stop %s", code); }
                }
            }

            logger.info({ inserted, totalBilbo: bilboStopIds.size }, "renfe: stops synced");

            // Remove stops that no longer exist in the source
            const syncedCodes = [...bilboStopIds].map((c) => cleanCode(c));
            if (syncedCodes.length) {
                const keep = new Set(syncedCodes);
                const refs = await db.select({ code: lineStops.stopCode }).from(lineStops);
                for (const r of refs) keep.add(r.code);
                await db.delete(stops).where(and(eq(stops.company, COMPANY), notInArray(stops.code, [...keep])));
            }

            if (dir) rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            logger.error(e, "renfe: stops sync failed");
        }
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        const now = Date.now();

        // Collect all departures, then group by line+destination
        const allDepartures: Array<{ minutes: number; destiny: string; line: string }> = [];

        // Helper to parse "18-07-2026 11:20:00" → minutes from now
        // The EPE API returns times in Europe/Madrid timezone (CET/CEST).
        // Since the server may run in UTC, we must adjust the timezone offset.
        function parseDeparture(line: string, dateStr: string, destiny: string) {
            const [datePart, timePart] = dateStr.split(" ");
            const [day, month, year] = datePart.split("-").map(Number);
            const [hour, minute] = timePart.split(":").map(Number);
            // Create the date as if the components were UTC
            const utcMs = Date.UTC(year, month - 1, day, hour, minute);
            // Get Europe/Madrid UTC offset at that moment and subtract it
            const offsetMin = getTzOffset("Europe/Madrid", new Date(utcMs));
            const departure = new Date(utcMs - offsetMin * 60000);
            return {
                minutes: Math.max(0, Math.round((departure.getTime() - now) / 60000)),
                destiny,
                line,
            };
        }

        // Primary source: EPE API
        try {
            const res = await fetch(`${EPE_API}/estaciones/${stopCode}`, {
                headers: epeHeaders,
                signal: AbortSignal.timeout(15000),
            });
            if (res.ok) {
                const data = await res.json() as any;
                for (const s of (data?.estacion?.salidas ?? [])) {
                    const line = (s.linea || "").trim();
                    if (!line) continue;
                    const dateStr = s.horaSalidaReal || s.horaSalidaPlanificada;
                    if (!dateStr) continue;
                    const destiny = s.destinoNombre || s.destino || "";
                    allDepartures.push(parseDeparture(line, dateStr, destiny));
                }
            }
        } catch (e) {
            logger.warn(e, "renfe: EPE API failed, trying flota.json");
        }

        // Fallback: flota.json
        if (allDepartures.length === 0) {
            try {
                const res = await fetch(`${FLOTA_URL}?v=${now}`, {
                    headers: { accept: "application/json" },
                    signal: AbortSignal.timeout(10000),
                });
                if (res.ok) {
                    const data = await res.json() as any;
                    for (const t of (data?.trenes ?? [])) {
                        if (t.nucleo !== NUCLEO_BILBAO) continue;
                        if (String(t.codEstSig) !== stopCode && String(t.codEstAct) !== stopCode) continue;
                        const line = (t.codLinea || "").trim();
                        if (!line) continue;
                        let mins = 0;
                        if (t.horaLlegadaSigEst) {
                            mins = Math.max(0, Math.round((new Date(t.horaLlegadaSigEst).getTime() - now) / 60000));
                        } else {
                            mins = Math.max(0, parseInt(t.retrasoMin || "0"));
                        }
                        let destiny = t.codEstDest || "";
                        try {
                            const [destStop] = await db.select({ name: stops.name }).from(stops).where(eq(stops.code, cleanCode(destiny))).limit(1);
                            if (destStop?.name) destiny = destStop.name;
                        } catch { /* ignore */ }
                        allDepartures.push({ minutes: mins, destiny, line });
                    }
                }
            } catch (e) {
                logger.warn(e, "renfe: flota.json fallback failed");
            }
        }

        // Group by line+destination and keep the two closest times per group
        const grouped = new Map<string, { minutes: number[]; destiny: string; line: string }>();
        for (const d of allDepartures) {
            const key = `${d.line}:${d.destiny}`;
            if (!grouped.has(key)) {
                grouped.set(key, { minutes: [], destiny: d.destiny, line: d.line });
            }
            const g = grouped.get(key)!;
            g.minutes.push(d.minutes);
        }

        const results: ProviderStopTime[] = [];
        for (const g of grouped.values()) {
            g.minutes.sort((a, b) => a - b);
            const mins = g.minutes.slice(0, 2);
            while (mins.length < 2) mins.push(0);
            results.push({ minutes: mins, destiny: g.destiny, line: g.line });
        }

        results.sort((a, b) => a.minutes[0] - b.minutes[0]);
        return results;
    }

    async syncVehiclePositions(): Promise<void> {}
    async syncAlerts(): Promise<void> {}
    async syncTripUpdates(): Promise<void> {}
}

export const renfeProvider = new RenfeProvider();