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

export async function syncStops() {
    const data = await bizkaibus.fetchStops();
    if (!data.length) {
        logger.warn("No stops data received");
        return;
    }

    const seen = new Set<string>();
    let inserted = 0;
    for (const s of data) {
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
                    longitude: s.longitude || null,
                    latitude: s.latitude || null,
                })
                .onConflictDoUpdate({
                    target: stops.code,
                    set: {
                        name: s.name || "Parada " + code,
                        municipality: s.municipality || null,
                        longitude: s.longitude || null,
                        latitude: s.latitude || null,
                    },
                });
            inserted++;
        } catch (e) {
            logger.error(e, "Error syncing stop %s", code);
        }
    }
    logger.info({ total: seen.size, inserted }, "Synced stops");
}
