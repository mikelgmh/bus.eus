import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops, lineStops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { logger } from "../../lib/logger";

const COMPANY = "euskotren";

// Euskotren lines: E1 (Bilbao-Donostia), E2 (Lasarte-Hendaia), E3 (Etxebarri-Lezama),
// E4 (Bilbao-Bermeo), E5 (Durango-Ermua), TR (Tranvía Bilbao), FK (Funicular Larreineta)
const LINE_NAMES: Record<string, string> = {
    E1: "Bilbao - Donostia",
    E2: "Lasarte - Hendaia",
    E3: "Etxebarri - Lezama",
    E4: "Bilbao - Bermeo",
    E5: "Durango - Ermua",
};

const GTFS_RT_TRIP_UPDATES = "https://gtfs.euskotren.eus/Euskotren_tripupdate.pb";
const GTFS_RT_VEHICLE_POSITIONS = "https://gtfs.euskotren.eus/Euskotren_vehiclepositions.pb";

class EuskotrenProvider implements TransportProvider {
    id = COMPANY;
    name = "Euskotren";

    async syncLines(): Promise<void> {
        try {
            await db.insert(operators).values({ code: COMPANY, name: "Euskotren", company: COMPANY }).onConflictDoNothing();
            await db.delete(lines).where(eq(lines.company, COMPANY));

            for (const [code, desc] of Object.entries(LINE_NAMES)) {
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
            logger.info({ lines: Object.keys(LINE_NAMES).length }, "euskotren: lines synced");
        } catch (e) {
            logger.error(e, "euskotren: lines sync failed");
        }
    }

    async syncStops(): Promise<void> {
        // GTFS data is behind authentication — stops will be populated via SPARQL
        // or open data in a future update. For now, create the lines only.
        logger.info("euskotren: stops sync skipped (no GTFS access)");
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        // Real-time data from GTFS-RT is behind authentication
        // Return empty for now
        return [];
    }

    async syncVehiclePositions(): Promise<void> {}
    async syncAlerts(): Promise<void> {}
    async syncTripUpdates(): Promise<void> {}
}

export const euskotrenProvider = new EuskotrenProvider();