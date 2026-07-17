import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { readFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import AdmZip from "adm-zip";

const COMPANY = "metro";
const GTFS_URL = "https://cms.metrobilbao.eus/es/get/open_data/horarios/es";
const HOME_API = "https://api.metrobilbao.eus/metro_page/es/inicio";
const REAL_TIME_API = "https://api.metrobilbao.eus/metro/real-time";
const LINE_API = "https://api.metrobilbao.eus/metro/line-with-issues";
const FETCH_TIMEOUT = 120_000;

const METRO_LINES = ["l1", "l2", "l3"];

const STATION_NAMES: Record<string, string> = {
    ABA: "Abando", ABT: "Abatxolo", AIB: "Aiboa", ALG: "Algorta",
    ANS: "Ansio", ARE: "Areeta", ARZ: "Ariz", AST: "Astrabudua",
    BAG: "Bagatza", BAR: "Barakaldo", BAS: "Basarrate", BER: "Berango",
    BID: "Bidezabal", BOL: "Bolueta", BSR: "Basauri", CAV: "Zazpikaleak/Casco Viejo",
    DEU: "Deustu", ERA: "Erandio", ETX: "Etxebarri", GOB: "Gobela",
    GUR: "Gurutzeta/Cruces", IBB: "Ibarbengoa", IND: "Indautxu", KAB: "Kabiezes",
    LAM: "Lamiako", LAR: "Larrabasterra", LEI: "Leioa", LUT: "Lutxana",
    MOY: "Eliptikoa", NEG: "Neguri", PEN: "Peñota", PLE: "Plentzia",
    POR: "Portugalete", SAM: "San Mamés", SAN: "Santutxu", SAR: "Sarriko",
    SES: "Sestao", SIN: "San Ignazio", SOP: "Sopela", STZ: "Santurtzi",
    URB: "Urbinaga", URD: "Urduliz", ZZA: "Matiko", ZZB: "Uribarri",
    ZZC: "Zazpikaleak/Casco Viejo", ZZD: "Zurbaranbarri", ZZE: "Txurdinaga",
    ZZF: "Otxarkoaga", ZZG: "Kukullaga",
};

// Station info cache from API (uses hardcoded map as baseline)
let stationNames = new Map(Object.entries(STATION_NAMES));

async function loadStations(): Promise<void> {
    if (stationNames.size > Object.keys(STATION_NAMES).length) return;
    try {
        const res = await fetch(HOME_API, {
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(15000),
        });
        if (res.ok) {
            const data = await res.json() as any;
            const s = data?.configuration?.stations ?? {};
            for (const [code, info] of Object.entries(s)) {
                stationNames.set(code, (info as any).name);
            }
        }
    } catch (e) {
        logger.warn(e, "metro: failed to load stations, using fallback names");
    }
}

class MetroProvider implements TransportProvider {
    id = COMPANY;
    name = "Metro Bilbao";

    async syncLines(): Promise<void> {
        try {
            await loadStations();
            await db.insert(operators).values({ code: COMPANY, name: "Metro Bilbao", company: COMPANY }).onConflictDoNothing();

            const lineNames: Record<string, string> = {
                L1: "Línea 1: Etxebarri – Plentzia",
                L2: "Línea 2: Basauri – Kabiezes",
                L3: "Línea 3: Matiko – Kukullaga",
            };

            // Remove old Metro lines and re-insert
            await db.delete(lines).where(eq(lines.company, COMPANY));

            for (const [code, desc] of Object.entries(lineNames)) {
                await db.insert(lines).values({
                    code,
                    description: desc,
                    operatorCode: COMPANY,
                    company: COMPANY,
                }).onConflictDoUpdate({
                    target: lines.code,
                    set: { description: desc, operatorCode: COMPANY, company: COMPANY },
                });
            }
            logger.info({ lines: Object.keys(lineNames).length }, "metro: lines synced");
        } catch (e) {
            logger.error(e, "metro: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        try {
            await loadStations();

            // Collect all stations from line API and GTFS
            const seenStations = new Map<string, { name: string; lat: string; lon: string }>();

            // First, load stations from the home API
            for (const [code, info] of stationNames) {
                seenStations.set(code, { name: info.name, lat: "", lon: "" });
            }

            // Get coordinates from GTFS stops.txt
            try {
                const resGtfs = await fetch(GTFS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
                const buf = Buffer.from(await resGtfs.arrayBuffer());
                const tmpDir = join(tmpdir(), "metro-sync");
                if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });
                const zipPath = join(tmpDir, "metro.zip");
                writeFileSync(zipPath, buf);
                new AdmZip(zipPath).extractAllTo(tmpDir, true);

                // Build mapping from station name → coordinates from GTFS stops
                const stopsData = readGtfsCsv(join(tmpDir, "stops.txt"));
                const nameToCoord = new Map<string, { lat: string; lon: string }>();
                for (const s of stopsData) {
                    const name = s.stop_name?.trim() || "";
                    if (s.stop_lat && s.stop_lon) {
                        nameToCoord.set(name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""), { lat: s.stop_lat.trim(), lon: s.stop_lon.trim() });
                    }
                }

                for (const [code, info] of seenStations) {
                    const normName = info.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                    const coord = nameToCoord.get(normName);
                    if (coord) {
                        info.lat = coord.lat;
                        info.lon = coord.lon;
                    }
                }

                rmSync(tmpDir, { recursive: true, force: true });
            } catch (e) {
                logger.warn(e, "metro: could not load GTFS coordinates");
            }

            // Insert stops
            let inserted = 0;
            for (const [code, info] of seenStations) {
                try {
                    await db.insert(stops).values({
                        code,
                        name: info.name || "Estación " + code,
                        municipality: null,
                        latitude: info.lat || null,
                        longitude: info.lon || null,
                        company: COMPANY,
                    }).onConflictDoUpdate({
                        target: stops.code,
                        set: { name: info.name || "Estación " + code, latitude: info.lat || null, longitude: info.lon || null, company: COMPANY },
                    });
                    inserted++;
                } catch (e) { logger.error(e, "metro: stop %s", code); }
            }
            logger.info({ inserted }, "metro: stops synced");

            // Sync line-stops from the line API
            await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);

            let lineStopsInserted = 0;
            for (const lineSlug of METRO_LINES) {
                for (const dir of [1, 0]) {
                    try {
                        const res = await fetch(`${LINE_API}/${lineSlug}/${dir}`, {
                            headers: { accept: "application/json" },
                            signal: AbortSignal.timeout(15000),
                        });
                        if (!res.ok) continue;
                        const data = await res.json() as any;
                        const lineCode = lineSlug.toUpperCase();
                        const direction = dir === 1 ? "ida" : "vuelta";

                        // Collect stations in order across all segments
                        let orderIdx = 0;
                        const segments = Object.values(data) as Array<{ stations: Array<{ code: string; name: string }> }>;
                        // Sort segments by weight (first station's weight)
                        const sortedSegments = segments.sort((a, b) => {
                            const wA = (a.stations?.[0] as any)?.weight ?? 0;
                            const wB = (b.stations?.[0] as any)?.weight ?? 0;
                            return wA - wB;
                        });

                        const seen = new Set<string>();
                        for (const seg of sortedSegments) {
                            for (const st of (seg.stations ?? [])) {
                                const code = st.code as string;
                                if (!code || seen.has(code)) continue;
                                seen.add(code);
                                await db.insert(lineStops).values({
                                    lineCode,
                                    stopCode: code,
                                    orderIndex: orderIdx++,
                                    direction,
                                }).onConflictDoNothing();
                                lineStopsInserted++;
                            }
                        }
                    } catch (e) {
                        logger.warn({ line: lineSlug, dir, err: (e as Error).message }, "metro: line-stops fetch failed");
                    }
                }
            }
            logger.info({ lineStopsInserted }, "metro: line-stops synced");
        } catch (e) {
            logger.error(e, "metro: stops sync failed");
        }
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        await loadStations();
        if (!stationNames.has(stopCode)) return [];

        // Find which lines serve this stop and their destinations
        const linesForStop: Array<{ line: string; direction: string; destCode: string; destName: string }> = [];

        for (const lineSlug of METRO_LINES) {
            for (const dir of [1, 0]) {
                try {
                    const res = await fetch(`${LINE_API}/${lineSlug}/${dir}`, {
                        headers: { accept: "application/json" },
                        signal: AbortSignal.timeout(10000),
                    });
                    if (!res.ok) continue;
                    const data = await res.json() as any;
                    const segments = Object.values(data) as Array<{ stations: Array<{ code: string; name: string; line: string }> }>;
                    const sortedSegments = segments.sort((a, b) => {
                        const wA = (a.stations?.[0] as any)?.weight ?? 0;
                        const wB = (b.stations?.[0] as any)?.weight ?? 0;
                        return wA - wB;
                    });

                    // Collect ordered stations for this direction
                    const orderedStations: Array<{ code: string; name: string }> = [];
                    const seen = new Set<string>();
                    for (const seg of sortedSegments) {
                        for (const st of (seg.stations ?? [])) {
                            const code = st.code as string;
                            if (!code || seen.has(code)) continue;
                            seen.add(code);
                            orderedStations.push({ code, name: st.name || "" });
                        }
                    }

                    // Find this stop in the list
                    const idx = orderedStations.findIndex((s) => s.code === stopCode);
                    if (idx === -1) continue;

                    // Destination is the last station
                    const dest = orderedStations[orderedStations.length - 1];
                    const line = lineSlug.toUpperCase();
                    linesForStop.push({ line, direction: dir === 1 ? "ida" : "vuelta", destCode: dest.code, destName: dest.name || dest.code });
                } catch { /* skip */ }
            }
        }

        // Query real-time API for each direction
        const results: ProviderStopTime[] = [];
        const seenKeys = new Set<string>();

        for (const info of linesForStop) {
            const url = `${REAL_TIME_API}/${stopCode}/${info.destCode}`;
            try {
                const rtRes = await fetch(url, {
                    headers: { accept: "application/json", "content-type": "application/json" },
                    signal: AbortSignal.timeout(10000),
                });
                if (!rtRes.ok) continue;
                const rtData = await rtRes.json() as any;
                const trains = rtData?.trains ?? [];

                if (trains.length > 0) {
                    const mins = Math.round(trains[0].estimated);
                    const mins2 = trains.length > 1 ? Math.round(trains[1].estimated) : 0;
                    const key = `${info.line}:${info.destCode}`;
                    if (!seenKeys.has(key)) {
                        seenKeys.add(key);
                        results.push({
                            minutes: [mins, mins2],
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
    async syncAlerts(): Promise<void> {
        // Could be implemented from /get/open_data/json/avisos/es
    }
    async syncTripUpdates(): Promise<void> {}
}

function readGtfsCsv(path: string): Array<Record<string, string>> {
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