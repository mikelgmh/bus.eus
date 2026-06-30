import type { TransportProvider, ProviderStopTime } from "../types";
import { db } from "../../db";
import { lines, operators, stops } from "../../db/schema";
import { eq } from "drizzle-orm";
import { logger } from "../../lib/logger";

const LINES_CSV_URL = "https://www.bilbao.eus/aytoonline/jsp/opendata/bilbobus/od_lineas.jsp";
const COMPANY = "bilbobus";
const FETCH_TIMEOUT = 60_000;

async function fetchCsv(url: string): Promise<string> {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
}

function parseCsvLines(csv: string): Array<{ code: string; description: string }> {
    const lines: Array<{ code: string; description: string }> = [];
    const rows = csv.split("\n").map((r) => r.trim()).filter(Boolean);
    if (rows.length < 2) return lines;
    // Skip header row
    for (let i = 1; i < rows.length; i++) {
        const parts = rows[i].split(";");
        if (parts.length >= 2) {
            const code = parts[0].trim();
            const description = parts.slice(1).join(";").trim();
            if (code) lines.push({ code, description });
        }
    }
    return lines;
}

class BilbobusProvider implements TransportProvider {
    id = COMPANY;
    name = "Bilbobus";

    async syncLines(): Promise<void> {
        logger.info("Bilbobus: syncing lines...");
        const allLines: Array<{ code: string; description: string }> = [];

        try {
            const dayCsv = await fetchCsv(`${LINES_CSV_URL}?idioma=c&formato=csv&tipo=diurnas`);
            allLines.push(...parseCsvLines(dayCsv));
        } catch (e) {
            logger.warn(e, "Bilbobus: day lines fetch failed");
        }

        try {
            const nightCsv = await fetchCsv(`${LINES_CSV_URL}?idioma=c&formato=csv&tipo=nocturnas`);
            allLines.push(...parseCsvLines(nightCsv));
        } catch (e) {
            logger.warn(e, "Bilbobus: night lines fetch failed");
        }

        if (!allLines.length) {
            logger.warn("Bilbobus: no lines received");
            return;
        }

        // Ensure operator exists
        await db
            .insert(operators)
            .values({ code: COMPANY, name: "Bilbobus", company: COMPANY })
            .onConflictDoNothing();

        for (const l of allLines) {
            try {
                await db
                    .insert(lines)
                    .values({
                        code: l.code,
                        description: l.description,
                        operatorCode: COMPANY,
                        company: COMPANY,
                    })
                    .onConflictDoUpdate({
                        target: lines.code,
                        set: {
                            description: l.description,
                            operatorCode: COMPANY,
                            company: COMPANY,
                        },
                    });
            } catch (e) {
                logger.error(e, "Bilbobus: error syncing line %s", l.code);
            }
        }
        logger.info({ count: allLines.length }, "Bilbobus: lines synced");
    }

    async syncStops(): Promise<void> {
        logger.info("Bilbobus: stops sync not yet implemented");
    }

    async syncVehiclePositions(): Promise<void> {
        logger.info("Bilbobus: vehicle sync not yet implemented");
    }

    async syncAlerts(): Promise<void> {
        logger.info("Bilbobus: alerts sync not yet implemented");
    }

    async syncTripUpdates(): Promise<void> {
        logger.info("Bilbobus: trip updates not yet implemented");
    }

    async fetchStopTimes(_stopCode: string): Promise<ProviderStopTime[]> {
        return [];
    }
}

export const bilbobusProvider = new BilbobusProvider();
