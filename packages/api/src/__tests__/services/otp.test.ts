import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { OTP_FEEDS, OTP_OSM_URL, getOtpStatus, planRoute, geocode, reverseGeocode } from "../../services/otp";

describe("OTP service", () => {
    it("defines the four Bizkaia GTFS feeds", () => {
        expect(OTP_FEEDS.map((f) => f.provider).sort()).toEqual(["bilbobus", "bizkaibus", "kbus", "metro"]);
        for (const f of OTP_FEEDS) {
            expect(f.url).toMatch(/^https?:\/\//);
            expect(f.filename).toMatch(/-gtfs\.zip$/);
        }
    });

    it("points to the Euskadi OSM extract", () => {
        expect(OTP_OSM_URL).toMatch(/pais-vasco.*\.osm\.pbf$/);
    });

    it("returns a consistent status object", () => {
        const s = getOtpStatus();
        expect(s.dataDir).toBeTypeOf("string");
        expect(s.otpUrl).toBeTypeOf("string");
        expect(s.hasOsm).toBeTypeOf("boolean");
        expect(s.hasGraph).toBeTypeOf("boolean");
        expect(s.feeds).toHaveLength(4);
        expect(s.rebuilding).toBeTypeOf("boolean");
    });
});

describe("OTP planRoute", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => { originalFetch = globalThis.fetch; });
    afterEach(() => { globalThis.fetch = originalFetch; });

    function mockGraphQL(body: any) {
        globalThis.fetch = mock(async () =>
            new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }),
        ) as typeof fetch;
    }

    function mockCapture(): { sentBody: () => any } {
        let lastBody: any = null;
        globalThis.fetch = mock(async (url: string, init?: RequestInit) => {
            lastBody = JSON.parse((init?.body as string) || "{}");
            return new Response(JSON.stringify({ data: { planConnection: { edges: [] } } }), { status: 200, headers: { "Content-Type": "application/json" } });
        }) as typeof fetch;
        return { sentBody: () => lastBody };
    }

    it("always sends a valid modes object (never null)", async () => {
        const cap = mockCapture();
        await planRoute({ fromLat: 43.26, fromLon: -2.93, toLat: 43.32, toLon: -2.97 });
        const modes = cap.sentBody().variables.modes;
        expect(modes).toBeDefined();
        expect(modes.direct).toContain("WALK");
        expect(modes.transit.transit.length).toBeGreaterThan(0);
    });

    it("maps requested modes and sends a direct WALK-only request when only walk is requested", async () => {
        const cap = mockCapture();
        await planRoute({ fromLat: 1, fromLon: 2, toLat: 3, toLon: 4, modes: ["bus", "walk"] });
        expect(cap.sentBody().variables.modes.transit.transit).toEqual([{ mode: "BUS" }]);

        await planRoute({ fromLat: 1, fromLon: 2, toLat: 3, toLon: 4, modes: ["walk"] });
        const walkModes = cap.sentBody().variables.modes;
        expect(walkModes.direct).toEqual(["WALK"]);
        expect(walkModes.transit).toBeUndefined();
    });

    it("uses earliestDeparture by default and latestArrival with arriveBy", async () => {
        const cap = mockCapture();
        await planRoute({ fromLat: 1, fromLon: 2, toLat: 3, toLon: 4 });
        await planRoute({ fromLat: 1, fromLon: 2, toLat: 3, toLon: 4, arriveBy: true, time: "2026-08-05T10:00:00.000Z" });
        expect(cap.sentBody().variables.dateTime.earliestDeparture).toBeUndefined();
        expect(cap.sentBody().variables.dateTime.latestArrival).toBe("2026-08-05T10:00:00.000Z");
    });

    it("parses itinerary edges into the result", async () => {
        mockGraphQL({ data: { planConnection: { edges: [{ node: { start: "2026-08-05T09:00:00+02:00", end: "2026-08-05T09:30:00+02:00", duration: 1800, legs: [] } }] } } });
        const result = await planRoute({ fromLat: 43.26, fromLon: -2.93, toLat: 43.32, toLon: -2.97 });
        expect(result.itineraries).toHaveLength(1);
        expect(result.itineraries[0].duration).toBe(1800);
    });

    it("throws when the GraphQL response has errors", async () => {
        mockGraphQL({ errors: [{ message: "boom" }] });
        await expect(planRoute({ fromLat: 1, fromLon: 2, toLat: 3, toLon: 4 })).rejects.toThrow(/boom/);
    });
});

describe("OTP geocoding (Photon)", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => { originalFetch = globalThis.fetch; });
    afterEach(() => { globalThis.fetch = originalFetch; });

    function photonFeature(overrides: any = {}) {
        return {
            type: "Feature",
            properties: {
                osm_type: "N",
                osm_id: 123,
                name: "Gran Vía 1",
                type: "house",
                street: "Gran Vía",
                housenumber: "1",
                city: "Bilbao",
                district: "Abando",
                county: "Bizkaia",
                state: "Euskadi",
                country: "España",
                countrycode: "ES",
                postcode: "48001",
                ...overrides,
            },
            geometry: { type: "Point", coordinates: [-2.93, 43.26] },
        };
    }

    function photon(features: any[]) {
        globalThis.fetch = mock(async () =>
            new Response(JSON.stringify({ features }), { status: 200, headers: { "Content-Type": "application/json" } }),
        ) as typeof fetch;
    }

    it("normalizes a Photon feature into a GeocodeResult", async () => {
        photon([photonFeature()]);
        const results = await geocode("Gran Vía Bilbao", 3);
        expect(results).toHaveLength(1);
        expect(results[0].name).toBe("Gran Vía 1");
        expect(results[0].city).toBe("Bilbao");
        expect(results[0].lat).toBeCloseTo(43.26);
        expect(results[0].lon).toBeCloseTo(-2.93);
    });

    it("passes q, limit and location bias to Photon", async () => {
        let captured: URL | string = "";
        globalThis.fetch = mock(async (u: any) => {
            captured = u;
            return new Response(JSON.stringify({ features: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
        }) as typeof fetch;
        await geocode("plaza", 5, { lat: 43.26, lon: -2.93, radius: 0.5 });
        const url = captured instanceof URL ? captured : new URL(String(captured));
        expect(url.searchParams.get("q")).toBe("plaza");
        expect(url.searchParams.get("limit")).toBe("5");
        expect(url.searchParams.get("lat")).toBe("43.26");
        expect(url.searchParams.get("lon")).toBe("-2.93");
        expect(url.searchParams.get("radius")).toBe("0.5");
    });

    it("reverse geocodes a coordinate", async () => {
        photon([photonFeature()]);
        const result = await reverseGeocode(43.26, -2.93);
        expect(result).not.toBeNull();
        expect(result!.name).toBe("Gran Vía 1");
    });

    it("returns null when reverse geocoding finds nothing", async () => {
        photon([]);
        const result = await reverseGeocode(0, 0);
        expect(result).toBeNull();
    });
});
