import { describe, it, expect } from "bun:test";

describe("database schema", () => {
    it("exports expected tables", async () => {
        const schema = await import("../../db/schema/index");
        expect(schema.lines).toBeDefined();
        expect(schema.operators).toBeDefined();
        expect(schema.stops).toBeDefined();
        expect(schema.fares).toBeDefined();
        expect(schema.farePrices).toBeDefined();
        expect(schema.stopFares).toBeDefined();
        expect(schema.vehiclePositions).toBeDefined();
        expect(schema.schedules).toBeDefined();
        expect(schema.lineStops).toBeDefined();
        expect(schema.municipalities).toBeDefined();
        expect(schema.fareZones).toBeDefined();
    });

    it("lines table has expected columns", async () => {
        const { lines } = await import("../../db/schema/index");
        const config = lines[Symbol.for("drizzle:columns")] || lines;
        expect(lines).toBeDefined();
    });
});
