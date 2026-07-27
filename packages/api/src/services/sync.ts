import { db } from "../db";
import {
    lines,
    operators,
    fares,
    farePrices,
    stopFares,
    stops,
    vehiclePositions,
    syncHistory,
} from "../db/schema";
import { cache } from "./cache";
import { and, desc, eq, sql } from "drizzle-orm";
import * as bizkaibus from "./bizkaibus";
import { logger } from "../lib/logger";
import { readFileSync, readdirSync, existsSync } from "fs";
import { join } from "path";

export async function recordSync(providerId: string, service: string, status: "success" | "error", message?: string) {
    try {
        await db.insert(syncHistory).values({ providerId, service, status, message: message || null });
    } catch (e) {
        logger.error(e, "Failed to record sync history");
    }
}

const GTFS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export async function getLastSuccessfulSync(providerId: string, service: string): Promise<Date | null> {
    try {
        const rows = await db
            .select({ createdAt: syncHistory.createdAt })
            .from(syncHistory)
            .where(and(eq(syncHistory.providerId, providerId), eq(syncHistory.service, service), eq(syncHistory.status, "success")))
            .orderBy(desc(syncHistory.createdAt))
            .limit(1);
        return rows[0]?.createdAt || null;
    } catch (e) {
        logger.error(e, "Failed to get last successful sync");
        return null;
    }
}

export function isSyncStale(lastSync: Date | null, maxAgeMs: number): boolean {
    if (!lastSync) return true;
    return Date.now() - lastSync.getTime() > maxAgeMs;
}

export async function shouldSyncGtfs(providerId: string): Promise<boolean> {
    const lastSync = await getLastSuccessfulSync(providerId, "gtfs");
    return isSyncStale(lastSync, GTFS_MAX_AGE_MS);
}

export async function syncAll() {
    logger.info("Starting data sync...");
    try {
        await syncOperatorsAndLines();
        await syncFares();
        await syncStops();
        await recordSync("bizkaibus", "gtfs", "success");
        logger.info("Data sync complete");
    } catch (e: any) {
        await recordSync("bizkaibus", "gtfs", "error", e?.message);
        throw e;
    }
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
            logger.info("bizkaibus: lines synced");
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
    try {
        const data = await bizkaibus.fetchVehiclePositions();
        if (!data.length) {
            await recordSync("bizkaibus", "vehicles", "success");
            return;
        }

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
        logger.info("bizkaibus: vehicle positions synced");
        await recordSync("bizkaibus", "vehicles", "success");
    } catch (e: any) {
        await recordSync("bizkaibus", "vehicles", "error", e?.message);
        throw e;
    }
}

export async function syncAlerts() {
    try {
        const data = await bizkaibus.fetchServiceAlerts();
        if (!data.length) {
            await recordSync("bizkaibus", "alerts", "success");
            return;
        }
        cache.set("serviceAlerts", data, 120_000);
        logger.info({ count: data.length }, "Cached service alerts");
        logger.info("bizkaibus: alerts synced");
        await recordSync("bizkaibus", "alerts", "success");
    } catch (e: any) {
        await recordSync("bizkaibus", "alerts", "error", e?.message);
        throw e;
    }
}

export async function syncTripUpdates() {
    try {
        const data = await bizkaibus.fetchTripUpdates();
        if (!data.length) {
            await recordSync("bizkaibus", "trips", "success");
            return;
        }
        cache.set("tripUpdates", data, 120_000);
        logger.info({ count: data.length }, "Cached trip updates");
        logger.info("bizkaibus: trip updates synced");
        await recordSync("bizkaibus", "trips", "success");
    } catch (e: any) {
        await recordSync("bizkaibus", "trips", "error", e?.message);
        throw e;
    }
}

async function upsertStops(stopsList: Array<{ code: string; name: string; municipality?: string | null; latitude?: string | null; longitude?: string | null }>): Promise<Set<string>> {
    const seen = new Set<string>();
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
        } catch (e) {
            logger.error(e, "Error syncing stop %s", code);
        }
    }
    return seen;
}

async function syncStopsFromApi(): Promise<Set<string> | null> {
    try {
        logger.info("Trying TQW API...");
        const tqwData = await bizkaibus.fetchStopsFromTQW();
        if (tqwData.length) {
            await db.delete(stops).where(eq(stops.company, "bizkaibus"));
            const codes = await upsertStops(tqwData);
            logger.info({ total: codes.size }, "Synced and replaced stops from TQW API");
            return codes;
        }
        logger.warn("TQW returned no data, trying BBOA API...");
        const bboaData = await bizkaibus.fetchStops();
        if (bboaData.length) {
            await db.delete(stops).where(eq(stops.company, "bizkaibus"));
            const codes = await upsertStops(bboaData);
            logger.info({ total: codes.size }, "Synced and replaced stops from BBOA API");
            return codes;
        }
        return null;
    } catch (e) {
        logger.warn(e, "All API syncs failed, falling back to local files");
        return null;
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

    let inserted = 0;
    for (const [code, entry] of stopMap) {
        const coords = entry.coordinates || coordsMap.get(code);
        try {
            await db
                .insert(stops)
                .values({
                    code,
                    name: entry.name,
                    longitude: coords?.longitude || null,
                    latitude: coords?.latitude || null,
                })
                .onConflictDoUpdate({
                    target: stops.code,
                    set: {
                        name: entry.name,
                        longitude: coords?.longitude || null,
                        latitude: coords?.latitude || null,
                    },
                });
            inserted++;
        } catch (e) {
            logger.error(e, "Error syncing stop %s", code);
        }
    }
    logger.info({ total: stopMap.size, inserted, withCoordsFromFiles: coordsMap.size }, "Synced stops from files");
}

export async function syncStops() {
    const codes = await syncStopsFromApi();
    if (!codes) {
        await db.delete(stops).where(eq(stops.company, "bizkaibus"));
        await syncStopsFromFiles();
    }
    logger.info("bizkaibus: stops synced");
}
