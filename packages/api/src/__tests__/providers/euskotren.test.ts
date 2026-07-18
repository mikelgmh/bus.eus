import { describe, it, expect, beforeAll } from "bun:test";
import { db } from "../../db";
import { lines, stops, lineStops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { euskotrenProvider } from "../../providers/euskotren/index";

beforeAll(async () => {
    await euskotrenProvider.syncLines();
    await euskotrenProvider.syncStops();
});

describe("Euskotren provider", () => {
    it("syncLines creates all lines from GTFS", async () => {
        const result = await db.select({ code: lines.code }).from(lines)
            .where(sql`company = 'euskotren'`);
        const codes = result.map((r) => r.code).sort();
        expect(codes.length).toBeGreaterThanOrEqual(5);
        expect(codes).toContain("E1");
        expect(codes).toContain("E2");
        expect(codes).toContain("E3");
        expect(codes).toContain("E4");
    });

    it("has stops in DB after sync", async () => {
        const result = await db.select({ count: sql<number>`count(*)` }).from(stops)
            .where(sql`company = 'euskotren'`);
        expect(Number(result[0]?.count ?? 0)).toBeGreaterThan(10);
    });

    it("has line-stops for E1", async () => {
        const count = await db.select({ count: sql<number>`count(*)` }).from(lineStops)
            .where(eq(lineStops.lineCode, "E1"));
        expect(Number(count[0]?.count ?? 0)).toBeGreaterThan(2);
    });

    it("has line-stops for E4", async () => {
        const count = await db.select({ count: sql<number>`count(*)` }).from(lineStops)
            .where(eq(lineStops.lineCode, "E4"));
        expect(Number(count[0]?.count ?? 0)).toBeGreaterThan(2);
    });

    it("fetchStopTimes returns array", async () => {
        const times = await euskotrenProvider.fetchStopTimes("2576");
        expect(Array.isArray(times)).toBe(true);
    });

    it("no orphaned line-stops", async () => {
        const orphaned = await db.select({ count: sql<number>`count(*)` }).from(lineStops)
            .leftJoin(stops, eq(stops.code, lineStops.stopCode))
            .where(sql`line_code IN (SELECT code FROM lines WHERE company = 'euskotren') AND ${stops.code} IS NULL`);
        expect(Number(orphaned[0]?.count ?? 0)).toBe(0);
    });
});
