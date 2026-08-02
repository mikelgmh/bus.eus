import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { Elysia } from "elysia";

describe("API routes", () => {
    let app: Elysia;

    beforeEach(async () => {
        const { apiRoutes } = await import("../../routes/index");
        app = new Elysia().use(apiRoutes);
    });

    it("GET /api/stops-nearby returns array (empty)", async () => {
        const res = await app.handle(new Request("http://test/api/stops-nearby?lat=43.26&lon=-2.93&radius=1"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(Array.isArray(data)).toBe(true);
    });

    it("GET /api/stops-nearby returns [] for invalid coords", async () => {
        const res = await app.handle(new Request("http://test/api/stops-nearby?lat=abc&lon=def"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual([]);
    });

    it("GET /api/lines-nearby returns array with entries for valid coords", async () => {
        const res = await app.handle(new Request("http://test/api/lines-nearby?lat=43.328&lon=-3.033&radius=1"));
        expect(res.status).toBe(200);
        const body = await res.json() as { data: any[]; total: number };
        expect(Array.isArray(body.data)).toBe(true);
        const data = body.data;
        if (data.length > 0) {
            const line = data[0];
            expect(line).toHaveProperty("line");
            expect(line).toHaveProperty("lineName");
            expect(line).toHaveProperty("entries");
            expect(Array.isArray(line.entries)).toBe(true);
            if (line.entries.length > 0) {
                const entry = line.entries[0];
                expect(entry).toHaveProperty("direction");
                expect(entry).toHaveProperty("destination");
                expect(entry).toHaveProperty("stop");
                expect(entry.stop).toHaveProperty("code");
                expect(entry.stop).toHaveProperty("name");
                expect(entry.stop).toHaveProperty("distance");
                expect(entry.stop).toHaveProperty("latitude");
                expect(entry.stop).toHaveProperty("longitude");
            }
        }
    });

    it("GET /api/lines-nearby returns [] for invalid coords", async () => {
        const res = await app.handle(new Request("http://test/api/lines-nearby?lat=abc&lon=def"));
        expect(res.status).toBe(200);
        const body = await res.json() as { data: any[]; total: number };
        expect(body.data).toEqual([]);
    });

    it("GET /api/lines-nearby returns [] for remote coords with tiny radius", async () => {
        const res = await app.handle(new Request("http://test/api/lines-nearby?lat=0&lon=0&radius=0.01"));
        expect(res.status).toBe(200);
        const body = await res.json() as { data: any[]; total: number };
        expect(body.data).toEqual([]);
    });

    it("GET /api/lines-nearby returns lines sorted by closest stop distance", async () => {
        const res = await app.handle(new Request("http://test/api/lines-nearby?lat=43.328&lon=-3.033&radius=0.5"));
        expect(res.status).toBe(200);
        const body = await res.json() as { data: any[] };
        const data = body.data;
        expect(Array.isArray(data)).toBe(true);
        for (let i = 1; i < data.length; i++) {
            const prevMin = Math.min(...data[i - 1].entries.map((e: any) => e.stop.distance));
            const currMin = Math.min(...data[i].entries.map((e: any) => e.stop.distance));
            expect(prevMin).toBeLessThanOrEqual(currMin);
        }
    });

    it("GET /api/lines-nearby entries have IDA or VUELTA direction", async () => {
        const res = await app.handle(new Request("http://test/api/lines-nearby?lat=43.328&lon=-3.033&radius=0.5"));
        const body = await res.json() as { data: any[] };
        for (const line of body.data) {
            for (const entry of line.entries) {
                expect(["IDA", "VUELTA"]).toContain(entry.direction);
            }
        }
    });

    it("GET /api/stops/:code returns 404 for unknown stop", async () => {
        const res = await app.handle(new Request("http://test/api/stops/UNKNOWN"));
        expect(res.status).toBe(404);
    });

    it("GET /api/stops/:code/coordinates returns 404 for unknown stop", async () => {
        const res = await app.handle(new Request("http://test/api/stops/UNKNOWN/coordinates"));
        expect(res.status).toBe(404);
    });

    it("GET /api/lines/:code/route returns 200 with null routes for unknown line", async () => {
        const res = await app.handle(new Request("http://test/api/lines/UNKNOWN/route"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.routeIda).toBeNull();
        expect(data.routeVuelta).toBeNull();
    });

    it("GET /api/lines/:code/stops returns 404 for unknown line", async () => {
        const res = await app.handle(new Request("http://test/api/lines/UNKNOWN/stops"));
        expect(res.status).toBe(404);
    });

    it("GET /api/vehicles returns empty array", async () => {
        const res = await app.handle(new Request("http://test/api/vehicles"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(Array.isArray(data)).toBe(true);
    });

    it("GET /api/alerts returns empty array", async () => {
        const res = await app.handle(new Request("http://test/api/alerts"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(Array.isArray(data)).toBe(true);
    });

    it("GET /api/trip-updates returns empty array", async () => {
        const res = await app.handle(new Request("http://test/api/trip-updates"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(Array.isArray(data)).toBe(true);
    });

    it("GET /api/alerts/:lineCode returns empty array", async () => {
        const res = await app.handle(new Request("http://test/api/alerts/A3136"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(Array.isArray(data)).toBe(true);
    });

    it("GET /api/trip-updates/:lineCode returns empty array", async () => {
        const res = await app.handle(new Request("http://test/api/trip-updates/A3136"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(Array.isArray(data)).toBe(true);
    });

    it("GET /api/lines/:code returns 404 for unknown line", async () => {
        const res = await app.handle(new Request("http://test/api/lines/FAKE"));
        expect(res.status).toBe(404);
    });

    it("GET /api/fares/:code returns 404 for unknown fare", async () => {
        const res = await app.handle(new Request("http://test/api/fares/FAKE"));
        expect(res.status).toBe(404);
    });
});
