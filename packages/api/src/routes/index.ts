import { Elysia } from "elysia";
import { db } from "../db";
import {
    lines,
    operators,
    stops,
    fares,
    farePrices,
    vehiclePositions,
    schedules,
} from "../db/schema";
import { eq, sql } from "drizzle-orm";
import { cache } from "../services/cache";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

const LINES_DATA_DIR = join(import.meta.dir, "..", "data", "lines");
const COORDS_PATH = join(import.meta.dir, "..", "data", "stops-coordinates.json");

let stopsCoordinates: Array<{ code: string; coordinates: { latitude: string; longitude: string } }> = [];
try {
    stopsCoordinates = JSON.parse(readFileSync(COORDS_PATH, "utf-8"));
} catch {
    console.warn("[routes] Could not load stops coordinates");
}

export const apiRoutes = new Elysia({ prefix: "/api" })
    .get("/lines", async () => {
        return db
            .select({
                code: lines.code,
                description: lines.description,
                operator: operators.name,
                fareCode: lines.fareCode,
                type: lines.typeEs,
            })
            .from(lines)
            .leftJoin(operators, eq(operators.code, lines.operatorCode));
    })
    .get("/lines/:code", async ({ params: { code } }) => {
        const [line] = await db
            .select()
            .from(lines)
            .where(eq(lines.code, code))
            .leftJoin(operators, eq(operators.code, lines.operatorCode))
            .limit(1);
        if (!line) return new Response("Not found", { status: 404 });
        return line;
    })
    .get("/lines/:code/schedules", async ({ params: { code } }) => {
        return db
            .select()
            .from(schedules)
            .where(eq(schedules.lineCode, code))
            .orderBy(schedules.periodFrom);
    })
    .get("/stops", async ({ query }) => {
        const qb = db.select().from(stops);

        if (query.bbox) {
            const [south, west, north, east] = (query.bbox as string).split(",").map(Number);
            return db
                .select()
                .from(stops)
                .where(
                    sql`CAST(latitude AS numeric) BETWEEN ${south} AND ${north} 
                        AND CAST(longitude AS numeric) BETWEEN ${west} AND ${east}`
                );
        }

        if (query.search) {
            return db
                .select()
                .from(stops)
                .where(sql`name ILIKE ${`%${query.search}%`}`)
                .limit(50);
        }

        return qb.limit(100);
    })
    .get("/stops/:code", async ({ params: { code } }) => {
        const [stop] = await db.select().from(stops).where(eq(stops.code, code)).limit(1);
        if (!stop) return new Response("Not found", { status: 404 });
        return stop;
    })
    .get("/vehicles", async () => {
        let positions = cache.get("vehiclePositions");
        if (!positions) {
            positions = await db
                .select()
                .from(vehiclePositions)
                .orderBy(sql`created_at DESC`)
                .limit(200);
            cache.set("vehiclePositions", positions, 15_000);
        }
        return positions;
    })
    .get("/vehicles/:lineCode", async ({ params: { lineCode } }) => {
        const positions = await db
            .select()
            .from(vehiclePositions)
            .where(eq(vehiclePositions.lineCode, lineCode))
            .orderBy(sql`created_at DESC`)
            .limit(50);
        return positions;
    })
    .get("/fares", async () => {
        return db.select().from(fares);
    })
    .get("/fares/:code", async ({ params: { code } }) => {
        const [fare] = await db.select().from(fares).where(eq(fares.code, code)).limit(1);
        if (!fare) return new Response("Not found", { status: 404 });

        const prices = await db
            .select()
            .from(farePrices)
            .where(eq(farePrices.fareCode, code));

        return { ...fare, prices };
    })
    .get("/lines/:code/stops", async ({ params: { code } }) => {
        const filePath = join(LINES_DATA_DIR, `${code}.json`);
        if (!existsSync(filePath)) return new Response("Not found", { status: 404 });
        const data = JSON.parse(readFileSync(filePath, "utf-8"));
        return data;
    })
    .get("/stops/:code/coordinates", async ({ params: { code } }) => {
        const found = stopsCoordinates.find((s) => s.code === code);
        if (!found) return new Response("Not found", { status: 404 });
        return found.coordinates;
    })
    .get("/alerts", async () => {
        const alerts = cache.get("serviceAlerts");
        if (!alerts) return [];
        return alerts;
    })
    .get("/alerts/:lineCode", async ({ params: { lineCode } }) => {
        const alerts = cache.get("serviceAlerts") as Array<{ affectedLines: string[] }> | null;
        if (!alerts) return [];
        return alerts.filter((a) => a.affectedLines.includes(lineCode));
    })
    .get("/trip-updates", async () => {
        const updates = cache.get("tripUpdates");
        if (!updates) return [];
        return updates;
    })
    .get("/trip-updates/:lineCode", async ({ params: { lineCode } }) => {
        const updates = cache.get("tripUpdates") as Array<{ lineCode: string }> | null;
        if (!updates) return [];
        return updates.filter((u) => u.lineCode === lineCode);
    })
    .get("/lines/:code/route", async ({ params: { code } }) => {
        const filePath = join(LINES_DATA_DIR, `${code}.json`);
        if (!existsSync(filePath)) return new Response("Not found", { status: 404 });
        const data = JSON.parse(readFileSync(filePath, "utf-8"));
        return {
            code: data.code,
            name: data.name,
            routeIda: data.routeIda || null,
            routeVuelta: data.routeVuelta || null,
        };
    });
