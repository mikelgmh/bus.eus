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
