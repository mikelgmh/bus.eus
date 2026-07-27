import type { TransportProvider, ProviderStopTime } from "../types";
import * as api from "../../services/bizkaibus";
import { syncAll, syncVehiclePositions, syncAlerts, syncTripUpdates, syncStops } from "../../services/sync";
import { db } from "../../db";
import { lines } from "../../db/schema";
import { eq } from "drizzle-orm";

// In-memory cache: line code → derived destination name (e.g., "62" → "Santurtzi")
const lineDestinyCache = new Map<string, string>();

async function resolveDestiny(lineCode: string): Promise<string> {
    const cached = lineDestinyCache.get(lineCode);
    if (cached !== undefined) return cached;
    try {
        const [row] = await db.select({ description: lines.description })
            .from(lines).where(eq(lines.code, lineCode)).limit(1);
        if (row?.description) {
            const parts = row.description.split(/\s*-\s*/).filter(Boolean);
            const dest = parts[parts.length - 1]?.trim() || row.description;
            lineDestinyCache.set(lineCode, dest);
            return dest;
        }
    } catch {}
    lineDestinyCache.set(lineCode, "");
    return "";
}

class BizkaibusProvider implements TransportProvider {
    id = "bizkaibus";
    name = "Bizkaibus";
    color = "#33995F";
    url = "bizkaia.eus";

    async syncLines(): Promise<void> {
        await syncAll();
    }

    async syncStops(): Promise<void> {
        await syncStops();
    }

    async syncVehiclePositions(): Promise<void> {
        await syncVehiclePositions();
    }

    async syncAlerts(): Promise<void> {
        await syncAlerts();
    }

    async syncTripUpdates(): Promise<void> {
        await syncTripUpdates();
    }

    async fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]> {
        stopCode = stopCode.padStart(4, "0");
        const url = `https://apli.bizkaia.net/APPS/DANOK/TQWS/TQ.ASMX/GetPasoParadaMobile_JSON?callback=jsonp&strLinea=*&strParada=${stopCode}`;
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
            const text = await res.text();
            const jsonMatch = text.match(/\{.*\}/);
            if (!jsonMatch) return [];
            const parsed = JSON.parse(jsonMatch[0].replace(/'/g, '"'));
            if (parsed.STATUS !== "OK") return [];
            const xml = parsed.Resultado as string;
            const pasoMatch = xml.match(/<PasoParada>([\s\S]*?)<\/PasoParada>/g);
            if (!pasoMatch) return [];
            const result: ProviderStopTime[] = [];
            for (const block of pasoMatch) {
                const e1 = block.match(/<e1><minutos>(\d+)<\/minutos>.*?<\/e1>/);
                const e2 = block.match(/<e2><minutos>(\d+)<\/minutos>.*?<\/e2>/);
                const ruta = block.match(/<ruta>([^<]*)<\/ruta>/);
                const linea = block.match(/<linea>([^<]*)<\/linea>/);
                if (e1 || e2) {
                    result.push({
                        minutes: [e1 ? parseInt(e1[1]) : 0, e2 ? parseInt(e2[1]) : 0],
                        destiny: ruta ? ruta[1] : "",
                        line: linea ? linea[1] : "",
                    });
                }
            }
            // When the API returns the line number as the route name (e.g., "62" instead of "Bilbao - Santurtzi"),
            // derive a proper destination from the line's static description in the DB.
            for (const item of result) {
                if (!item.destiny || item.destiny === item.line) {
                    const resolved = await resolveDestiny(item.line);
                    if (resolved) item.destiny = resolved;
                }
            }
            return result;
        } catch {
            return [];
        }
    }
}

export const bizkaibusProvider = new BizkaibusProvider();
