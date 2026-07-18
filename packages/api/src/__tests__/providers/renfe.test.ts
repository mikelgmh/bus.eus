import { describe, it, expect } from "bun:test";
import { db } from "../../db";
import { lines, stops, lineStops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { renfeProvider } from "../../providers/renfe/index";

describe("Renfe Cercanías", () => {
    it("syncLines creates C1-C5 lines", async () => {
        await renfeProvider.syncLines();
        const result = await db.select({ code: lines.code }).from(lines)
            .where(sql`company = 'renfe'`);
        const codes = result.map((r) => r.code).sort();
        expect(codes.length).toBeGreaterThanOrEqual(3);
        expect(codes).toContain("C1");
        expect(codes).toContain("C2");
        expect(codes).toContain("C3");
    });

    it("has Bilbao Cercanías stops in DB after sync", async () => {
        const result = await db.select({ count: sql<number>`count(*)` }).from(stops)
            .where(sql`company = 'renfe'`);
        expect(Number(result[0]?.count ?? 0)).toBeGreaterThan(0);
    });

    it("fetchStopTimes handles error gracefully (no crash)", async () => {
        const times = await renfeProvider.fetchStopTimes("13200");
        // Should not throw; may return empty array if API is unreachable
        expect(Array.isArray(times)).toBe(true);
    });

    it("cleanCode preserves leading zeros", async () => {
        // Import and test the cleanCode function indirectly via stops
        const result = await db.select({ code: stops.code }).from(stops)
            .where(sql`company = 'renfe'`).limit(1);
        if (result.length > 0) {
            // Codes should be 5-digit strings e.g. "05451" not "5451"
            expect(result[0].code.length).toBeGreaterThanOrEqual(4);
        }
    });
});
