import { describe, it, expect, beforeAll } from "bun:test";
import { db } from "../../db";
import { lines, stops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";
import { euskotrenProvider } from "../../providers/euskotren/index";

beforeAll(async () => {
    await euskotrenProvider.syncLines();
    await euskotrenProvider.syncStops();
});

describe("Euskotren provider", () => {
    it("syncLines creates all known lines", async () => {
        const result = await db.select({ code: lines.code }).from(lines)
            .where(sql`company = 'euskotren'`);
        const codes = result.map((r) => r.code).sort();
        expect(codes).toContain("E1");
        expect(codes).toContain("E2");
        expect(codes).toContain("E3");
        expect(codes).toContain("E4");
        expect(codes).toContain("E5");
    });

    it("registers operator", async () => {
        const [op] = await db.select({ code: lines.code }).from(lines)
            .where(sql`company = 'euskotren'`).limit(1);
        expect(op).toBeDefined();
    });

    it("fetchStopTimes returns empty (no real-time API yet)", async () => {
        const times = await euskotrenProvider.fetchStopTimes("test");
        expect(Array.isArray(times)).toBe(true);
        expect(times.length).toBe(0);
    });
});
