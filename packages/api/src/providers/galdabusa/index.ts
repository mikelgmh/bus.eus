import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql, inArray, and, notInArray } from "drizzle-orm";
import { logger } from "../../lib/logger";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

const COMPANY = "galdabusa";
const DATA_FILE = join(import.meta.dir, "..", "..", "data", "galdabusa.json");

interface GaldabusaStop {
    code: string;
    name: string;
    latitude?: string;
    longitude?: string;
}

interface GaldabusaLine {
    code: string;
    description: string;
    paradasIda: string[];
    paradasVuelta: string[];
}

interface GaldabusaData {
    lines: GaldabusaLine[];
    stops: GaldabusaStop[];
}

function loadData(): GaldabusaData | null {
    try {
        if (!existsSync(DATA_FILE)) return null;
        return JSON.parse(readFileSync(DATA_FILE, "utf8")) as GaldabusaData;
    } catch (e) {
        logger.error(e as Error, "galdabusa: failed to load static data file");
        return null;
    }
}

class GaldabusaProvider implements TransportProvider {
    id = COMPANY;
    name = "Galdabusa";
    color = "#1D3557";
    url = "galdakao.eus";

    async syncLines(): Promise<void> {
        const data = loadData();
        if (!data) {
            logger.warn("galdabusa: no static data file available, skipping lines sync");
            return;
        }
        try {
            await db.insert(operators).values({ code: COMPANY, name: "Galdabusa", company: COMPANY }).onConflictDoNothing();
            const seen = new Set<string>();
            for (const l of data.lines) {
                if (!l.code || seen.has(l.code)) continue;
                seen.add(l.code);
                await db.insert(lines).values({
                    code: l.code,
                    description: l.description || l.code,
                    operatorCode: COMPANY,
                    company: COMPANY,
                }).onConflictDoUpdate({
                    target: lines.code,
                    set: { description: l.description || l.code, operatorCode: COMPANY, company: COMPANY },
                });
            }
            const staleLines = await db.select({ code: lines.code }).from(lines)
                .where(and(eq(lines.company, COMPANY), notInArray(lines.code, [...seen])));
            if (staleLines.length) {
                await db.delete(lineStops).where(inArray(lineStops.lineCode, staleLines.map((s) => s.code)));
                await db.delete(lines).where(and(eq(lines.company, COMPANY), notInArray(lines.code, [...seen])));
            }
            logger.info({ count: data.lines.length }, "galdabusa: lines synced");
        } catch (e) {
            logger.error(e as Error, "galdabusa: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        const data = loadData();
        if (!data) {
            logger.warn("galdabusa: no static data file available, skipping stops sync");
            return;
        }
        try {
            let inserted = 0;
            const syncedCodes = new Set<string>();
            for (const s of data.stops) {
                if (!s.code || syncedCodes.has(s.code)) continue;
                syncedCodes.add(s.code);
                try {
                    await db.insert(stops).values({
                        code: s.code,
                        name: s.name || "Parada " + s.code,
                        municipality: "Galdakao",
                        latitude: s.latitude || null,
                        longitude: s.longitude || null,
                        company: COMPANY,
                    }).onConflictDoUpdate({
                        target: stops.code,
                        set: { name: s.name || "Parada " + s.code, municipality: "Galdakao", latitude: s.latitude || null, longitude: s.longitude || null, company: COMPANY },
                    });
                    inserted++;
                } catch (e) { logger.error(e as Error, "galdabusa: stop %s", s.code); }
            }

            const allLineStops: Array<{ lineCode: string; stopCode: string; orderIndex: number; direction: string }> = [];
            for (const l of data.lines) {
                l.paradasIda.forEach((code, i) => allLineStops.push({ lineCode: l.code, stopCode: code, orderIndex: i, direction: "ida" }));
                l.paradasVuelta.forEach((code, i) => allLineStops.push({ lineCode: l.code, stopCode: code, orderIndex: i, direction: "vuelta" }));
            }

            let lineStopsInserted = 0;
            if (allLineStops.length) {
                await db.delete(lineStops).where(sql`line_code IN (SELECT code FROM lines WHERE company = ${COMPANY})`);
                for (let i = 0; i < allLineStops.length; i += 500) {
                    await db.insert(lineStops).values(allLineStops.slice(i, i + 500));
                    lineStopsInserted += Math.min(500, allLineStops.length - i);
                }
            }
            logger.info({ lineStopsInserted }, "galdabusa: line-stops synced");

            if (syncedCodes.size) {
                const keep = new Set(syncedCodes);
                const refs = await db.select({ code: lineStops.stopCode }).from(lineStops);
                for (const r of refs) keep.add(r.code);
                await db.delete(stops).where(and(eq(stops.company, COMPANY), notInArray(stops.code, [...keep])));
            }
            logger.info({ total: data.stops.length, inserted }, "galdabusa: stops synced");
        } catch (e) {
            logger.error(e as Error, "galdabusa: stops sync failed");
        }
    }

    async syncVehiclePositions(): Promise<void> {
        // No realtime feed available for Galdabusa
    }

    async syncAlerts(): Promise<void> {
        // No alerts feed available for Galdabusa
    }

    async syncTripUpdates(): Promise<void> {
        // No trip updates feed available for Galdabusa
    }

    async fetchStopTimes(_stopCode: string): Promise<ProviderStopTime[]> {
        // No realtime API available — the service only publishes static PDF schedules
        return [];
    }
}

export const galdabusaProvider = new GaldabusaProvider();
