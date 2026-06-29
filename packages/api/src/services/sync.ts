import { db } from "../db";
import {
    lines,
    operators,
    fares,
    farePrices,
    stopFares,
    stops,
    vehiclePositions,
} from "../db/schema";
import { cache } from "./cache";
import { eq, sql } from "drizzle-orm";
import * as bizkaibus from "./bizkaibus";
import { logger } from "../lib/logger";
import { readFileSync, readdirSync, existsSync } from "fs";
import { join } from "path";

export async function syncAll() {
    logger.info("Starting data sync...");
    await syncOperatorsAndLines();
    await syncFares();
    await syncStops();
    logger.info("Data sync complete");
}

async function syncOperatorsAndLines() {
    const data = await bizkaibus.fetchLines();
    if (!data.length) {
        logger.warn("No lines data received");
        return;
    }

    const operatorSet = new Set(data.map((l) => l.operator).filter(Boolean));
    for (const name of operatorSet) {
        const code = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        await db
            .insert(operators)
            .values({ code, name })
            .onConflictDoNothing();
    }

    for (const line of data) {
        const operatorCode = line.operator
            ? line.operator.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
            : null;
        await db
            .insert(lines)
            .values({
                code: line.code,
                description: line.description,
                operatorCode,
                fareCode: line.fareCode || null,
                typeEu: line.typeEu || null,
                typeEs: line.typeEs || null,
            })
            .onConflictDoUpdate({
                target: lines.code,
                set: {
                    description: line.description,
                    operatorCode,
                    fareCode: line.fareCode || null,
                    typeEu: line.typeEu || null,
                    typeEs: line.typeEs || null,
                },
            });
    }
    logger.info({ count: data.length }, "Synced lines");
}

async function syncFares() {
    const data = await bizkaibus.fetchFares();
    if (!data.length) return;

    for (const f of data) {
        await db
            .insert(fares)
            .values({
                code: f.code,
                descriptionEu: f.descriptionEu || null,
                descriptionEs: f.descriptionEs || null,
            })
            .onConflictDoUpdate({
                target: fares.code,
                set: { descriptionEu: f.descriptionEu, descriptionEs: f.descriptionEs },
            });

        for (const t of f.trips) {
            if (t.zoneOrigin && t.zoneDestiny) {
                await db
                    .insert(farePrices)
                    .values({
                        fareCode: f.code,
                        zoneOrigin: t.zoneOrigin,
                        zoneDestiny: t.zoneDestiny,
                        ticket: t.ticket || null,
                        creditrans: t.creditrans || null,
                        jubilados: t.jubilados || null,
                    })
                    .onConflictDoNothing();
            }
            if (t.stopOriginCode && t.stopDestinyCode) {
                await db
                    .insert(stopFares)
                    .values({
                        fareCode: f.code,
                        stopOriginCode: t.stopOriginCode,
                        stopOriginName: t.stopOriginName || null,
                        municipalityOrigin: t.municipalityOrigin || null,
                        stopDestinyCode: t.stopDestinyCode,
                        stopDestinyName: t.stopDestinyName || null,
                        municipalityDestiny: t.municipalityDestiny || null,
                        ticket: t.ticket || null,
                        creditrans: t.creditrans || null,
                        jubilados: t.jubilados || null,
                    })
                    .onConflictDoNothing();
            }
        }
    }
    logger.info({ count: data.length }, "Synced fare types");
}

export async function syncVehiclePositions() {
    const data = await bizkaibus.fetchVehiclePositions();
    if (!data.length) return;

    const batch = data.map((v) => ({
        vehicleRef: v.vehicleRef,
        lineCode: v.lineCode || null,
        journeyRef: v.journeyRef || null,
        longitude: v.longitude || "0",
        latitude: v.latitude || "0",
        stopPointRef: v.stopPointRef || null,
        recordedAt: new Date(v.recordedAt || Date.now()),
    }));

    if (batch.length) {
        await db.delete(vehiclePositions);
        for (let i = 0; i < batch.length; i += 50) {
            await db.insert(vehiclePositions).values(batch.slice(i, i + 50));
        }
    }
    logger.info({ count: batch.length }, "Synced vehicle positions");
}

export async function syncAlerts() {
    const data = await bizkaibus.fetchServiceAlerts();
    if (!data.length) return;
    cache.set("serviceAlerts", data, 120_000);
    logger.info({ count: data.length }, "Cached service alerts");
}

export async function syncTripUpdates() {
    const data = await bizkaibus.fetchTripUpdates();
    if (!data.length) return;
    cache.set("tripUpdates", data, 120_000);
    logger.info({ count: data.length }, "Cached trip updates");
}

async function upsertStops(stopsList: Array<{ code: string; name: string; municipality?: string | null; latitude?: string | null; longitude?: string | null }>): Promise<number> {
    const seen = new Set<string>();
    let count = 0;
    for (const s of stopsList) {
        const code = String(parseInt(s.code, 10));
        if (!code || seen.has(code)) continue;
        seen.add(code);
        try {
            await db
                .insert(stops)
                .values({
                    code,
                    name: s.name || "Parada " + code,
                    municipality: s.municipality || null,
                    latitude: s.latitude || null,
                    longitude: s.longitude || null,
                })
                .onConflictDoUpdate({
                    target: stops.code,
                    set: {
                        name: s.name || "Parada " + code,
                        municipality: s.municipality || null,
                        latitude: s.latitude || null,
                        longitude: s.longitude || null,
                    },
                });
            count++;
        } catch (e) {
            logger.error(e, "Error syncing stop %s", code);
        }
    }
    return count;
}

async function syncStopsFromApi(): Promise<boolean> {
    try {
        logger.info("Trying TQW API...");
        const tqwData = await bizkaibus.fetchStopsFromTQW();
        if (tqwData.length) {
            const count = await upsertStops(tqwData);
            logger.info({ total: tqwData.length, inserted: count }, "Synced stops from TQW API");
            return true;
        }
        logger.warn("TQW returned no data, trying BBOA API...");
        const bboaData = await bizkaibus.fetchStops();
        if (bboaData.length) {
            const count = await upsertStops(bboaData);
            logger.info({ total: bboaData.length, inserted: count }, "Synced stops from BBOA API");
            return true;
        }
        return false;
    } catch (e) {
        logger.warn(e, "All API syncs failed, falling back to local files");
        return false;
    }
}

async function syncStopsFromFiles() {
    const DATA_DIR = join(import.meta.dir, "..", "data");
    const LINES_DIR = join(DATA_DIR, "lines");
    const COORDS_PATH = join(DATA_DIR, "stops-coordinates.json");

    const stopMap = new Map<string, { name: string; coordinates?: { latitude: string; longitude: string } }>();
    const files = existsSync(LINES_DIR) ? readdirSync(LINES_DIR).filter((f) => f.endsWith(".json")) : [];
    for (const file of files) {
        const data = JSON.parse(readFileSync(join(LINES_DIR, file), "utf-8"));
        for (const key of ["paradasIda", "paradasVuelta"]) {
            for (const s of data[key] || []) {
                if (s.code) {
                    const code = String(parseInt(s.code, 10));
                    if (code && !stopMap.has(code)) {
                        stopMap.set(code, { name: s.name || "Parada " + code, coordinates: s.coordinates });
                    }
                }
            }
        }
    }

    const coordsMap = new Map<string, { latitude: string; longitude: string }>();
    try {
        const raw: Array<{ code: string; coordinates: { latitude: string; longitude: string } }> = JSON.parse(readFileSync(COORDS_PATH, "utf-8"));
        for (const s of raw) {
            const code = String(parseInt(s.code, 10));
            if (code && !coordsMap.has(code)) {
                coordsMap.set(code, s.coordinates);
            }
        }
    } catch {}

    const allCodes = new Set([...stopMap.keys(), ...coordsMap.keys()]);
    let inserted = 0;
    for (const code of allCodes) {
        const entry = stopMap.get(code);
        const coords = entry?.coordinates || coordsMap.get(code);
        try {
            await db
                .insert(stops)
                .values({
                    code,
                    name: entry?.name || "Parada " + code,
                    longitude: coords?.longitude || null,
                    latitude: coords?.latitude || null,
                })
                .onConflictDoUpdate({
                    target: stops.code,
                    set: {
                        name: entry?.name || "Parada " + code,
                        longitude: coords?.longitude || null,
                        latitude: coords?.latitude || null,
                    },
                });
            inserted++;
        } catch (e) {
            logger.error(e, "Error syncing stop %s", code);
        }
    }
    logger.info({ total: allCodes.size, inserted, withName: stopMap.size, withCoords: coordsMap.size }, "Synced stops from files");
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fillMissingNamesFromProximity() {
    const all = await db.select({ code: stops.code, name: stops.name, latitude: stops.latitude, longitude: stops.longitude }).from(stops);
    const unnamed = all.filter(s => s.name && s.name.startsWith("Parada ") && s.latitude && s.longitude);
    const named = all.filter(s => s.name && !s.name.startsWith("Parada ") && s.latitude && s.longitude);

    if (!unnamed.length || !named.length) return;

    let filled = 0;
    for (const u of unnamed) {
        const uLat = Number(u.latitude);
        const uLon = Number(u.longitude);
        if (isNaN(uLat) || isNaN(uLon)) continue;

        let best = { name: "", dist: Infinity };
        for (const n of named) {
            const nLat = Number(n.latitude);
            const nLon = Number(n.longitude);
            if (isNaN(nLat) || isNaN(nLon)) continue;
            const d = haversineKm(uLat, uLon, nLat, nLon);
            if (d < best.dist) { best = { name: n.name, dist: d }; }
        }

        if (best.dist < 0.05) { // within 50 meters
            await db.update(stops).set({ name: best.name }).where(eq(stops.code, u.code));
            filled++;
        }
    }
    if (filled > 0) logger.info({ filled }, "Filled missing stop names by proximity");
}

export async function syncStops() {
    const ok = await syncStopsFromApi();
    if (!ok) await syncStopsFromFiles();
    await fillMissingNamesFromProximity();
}
