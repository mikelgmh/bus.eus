import { describe, it, expect, beforeAll } from "bun:test";
import { db } from "../../db";
import { lines, stops, lineStops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { renfeProvider } from "../../providers/renfe/index";

beforeAll(async () => {
    await renfeProvider.syncLines();
    await renfeProvider.syncStops();
});

describe("Renfe integration — full flow", () => {
    it("lines exist", async () => {
        const result = await db.select({ code: lines.code }).from(lines)
            .where(sql`company = 'renfe'`);
        const codes = result.map((r) => r.code);
        expect(codes).toContain("C1");
        expect(codes).toContain("C2");
        expect(codes).toContain("C3");
    });

    it("stops exist in DB after sync", async () => {
        const result = await db.select({ count: sql<number>`count(*)` }).from(stops)
            .where(sql`company = 'renfe'`);
        expect(Number(result[0]?.count ?? 0)).toBeGreaterThan(10);
    });

    it("line-stops exist for C1", async () => {
        const stopRows = await db
            .select({ code: stops.code, name: stops.name })
            .from(lineStops)
            .leftJoin(stops, eq(stops.code, lineStops.stopCode))
            .where(sql`${lineStops.lineCode} = 'C1'`)
            .orderBy(lineStops.orderIndex);

        console.log(`C1 has ${stopRows.length} stops`);
        stopRows.slice(0, 5).forEach(r => console.log(`  ${r.code}: ${r.name || '(no name)'}`));
        expect(stopRows.length).toBeGreaterThanOrEqual(2);
        expect(stopRows.some(r => r.name && r.name.length > 0)).toBe(true);
    });

    it("line-stops exist for C2", async () => {
        const count = await db.select({ count: sql<number>`count(*)` }).from(lineStops)
            .where(eq(lineStops.lineCode, "C2"));
        expect(Number(count[0]?.count ?? 0)).toBeGreaterThan(2);
    });

    it("line-stops exist for C3", async () => {
        const count = await db.select({ count: sql<number>`count(*)` }).from(lineStops)
            .where(eq(lineStops.lineCode, "C3"));
        expect(Number(count[0]?.count ?? 0)).toBeGreaterThan(2);
    });

    it("no orphaned line-stops (all reference existing stops)", async () => {
        const orphaned = await db.select({ count: sql<number>`count(*)` }).from(lineStops)
            .leftJoin(stops, eq(stops.code, lineStops.stopCode))
            .where(sql`line_code IN (SELECT code FROM lines WHERE company = 'renfe') AND ${stops.code} IS NULL`);
        expect(Number(orphaned[0]?.count ?? 0)).toBe(0);
    });

    it("fetchStopTimes handles error gracefully", async () => {
        const times = await renfeProvider.fetchStopTimes("13200");
        expect(Array.isArray(times)).toBe(true);
    });
});
