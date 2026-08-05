import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import {
    mapItineraryToPlan,
    planTrip,
    searchPlaces,
    addRecentPlace,
    getRecentPlaces,
    getSavedPlaces,
    decode,
    type OtpItinerary,
} from "../../lib/routing";

// Construye una fecha local (2026-08-05) en ISO para que el formateo HH:MM sea
// independiente de la zona horaria del entorno de tests.
const iso = (h: number, m: number) => new Date(2026, 7, 5, h, m).toISOString();

function leg(overrides: any = {}): any {
    return {
        transitLeg: false,
        mode: "WALK",
        duration: 300,
        distance: 350,
        from: { name: "A", lat: 43.26, lon: -2.93, departure: { scheduledTime: iso(8, 0) } },
        to: { name: "B", lat: 43.27, lon: -2.92, arrival: { scheduledTime: iso(8, 5) } },
        legGeometry: { points: "_p~iF~ps|U" },
        steps: [{ relativeDirection: "CONTINUE", streetName: "Kastrexana" }],
        stopCalls: [],
        ...overrides,
    };
}

function rideLeg(overrides: any = {}): any {
    return leg({
        transitLeg: true,
        mode: "BUS",
        distance: 5000,
        from: { name: "Bilbao", lat: 43.27, lon: -2.92, departure: { scheduledTime: iso(8, 10) } },
        to: { name: "Getxo", lat: 43.33, lon: -2.98, arrival: { scheduledTime: iso(8, 30) } },
        route: { gtfsId: "bizkaibus:A3136", shortName: "A3136", longName: "Bilbao - Getxo" },
        headsign: "Getxo",
        stopCalls: [
            { stopLocation: { gtfsId: "bizkaibus:1", code: "1", name: "Bilbao" }, schedule: { time: { departure: iso(8, 10) } } },
            { stopLocation: { gtfsId: "bizkaibus:2", code: "2", name: "Intermedia" }, schedule: { time: { departure: iso(8, 20) } } },
            { stopLocation: { gtfsId: "bizkaibus:3", code: "3", name: "Getxo" }, schedule: { time: { arrival: iso(8, 30) } } },
        ],
        ...overrides,
    });
}

function itinerary(legs: any[]): OtpItinerary {
    return {
        start: iso(8, 0),
        end: iso(8, 30),
        duration: 1800,
        numberOfTransfers: 0,
        waitingTime: 0,
        walkDistance: 350,
        legs,
    } as OtpItinerary;
}

describe("mapItineraryToPlan", () => {
    it("maps a walk+ride+walk itinerary into walk/ride legs with colors and geometry", () => {
        const plan = mapItineraryToPlan(itinerary([leg(), rideLeg(), leg()]), 0, "0");

        expect(plan.totalMinutes).toBe(30);
        expect(plan.walkMinutes).toBe(10);
        expect(plan.departTime).toBe("08:00");
        expect(plan.arriveTime).toBe("08:30");
        expect(plan.transfers).toBe(0);
        expect(plan.reliability).toBe("alta");
        expect(plan.price).toBe("1,35 €");

        const walks = plan.legs.filter((l) => l.kind === "walk");
        const rides = plan.legs.filter((l) => l.kind === "ride");
        expect(walks).toHaveLength(2);
        expect(rides).toHaveLength(1);

        const ride = rides[0];
        expect(ride.code).toBe("A3136");
        expect(ride.company).toBe("Bizkaibus");
        expect(ride.boardTime).toBe("08:10");
        expect(ride.alightTime).toBe("08:30");
        expect(ride.headsign).toBe("Getxo");
        expect(ride.intermediateStops).toEqual([{ name: "Intermedia", time: "08:20" }]);
        expect(ride.geometry).toEqual([[-120.2, 38.5]]);
    });

    it("synthesizes wait legs when there is a gap between transit legs", () => {
        const plan = mapItineraryToPlan(
            itinerary([
                rideLeg(),
                rideLeg({
                    from: { name: "Getxo", lat: 43.33, lon: -2.98, departure: { scheduledTime: iso(8, 45) } },
                }),
            ]),
            0,
            "0",
        );
        const wait = plan.legs.find((l) => l.kind === "wait");
        expect(wait).toBeDefined();
        expect(wait!.minutes).toBe(15);
    });

    it("does not synthesize a wait for a small gap (<1 min)", () => {
        const plan = mapItineraryToPlan(
            itinerary([
                rideLeg(),
                rideLeg({
                    from: { name: "Getxo", lat: 43.33, lon: -2.98, departure: { scheduledTime: iso(8, 31) } },
                }),
            ]),
            0,
            "0",
        );
        expect(plan.legs.some((l) => l.kind === "wait")).toBe(false);
    });

    it("labels the first plan as the fastest", () => {
        const plan = mapItineraryToPlan(itinerary([leg()]), 0, "0");
        expect(plan.label).toBe("La más rápida");
        expect(plan.co2Grams).toBeGreaterThan(0);
    });
});

function itin(duration: number, startH: number, endH: number): OtpItinerary {
    return {
        start: iso(startH, 0),
        end: iso(endH, 0),
        duration,
        numberOfTransfers: 0,
        waitingTime: 0,
        walkDistance: 100,
        legs: [leg()],
    } as OtpItinerary;
}

describe("planTrip", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => { originalFetch = globalThis.fetch; });
    afterEach(() => { globalThis.fetch = originalFetch; });

    function mockPlan(itineraries: any[]) {
        const urls: string[] = [];
        globalThis.fetch = mock(async (url: any) => {
            urls.push(String(url));
            return new Response(JSON.stringify({ itineraries }), { status: 200, headers: { "Content-Type": "application/json" } });
        }) as typeof fetch;
        return () => urls;
    }

    it("sorts plans from fastest to slowest and labels them by ranking", async () => {
        const getUrls = mockPlan([itin(7020, 8, 9), itin(1800, 9, 9), itin(3300, 8, 9)]);
        const plans = await planTrip({ fromLat: 43.26, fromLon: -2.93, toLat: 43.32, toLon: -2.97 });

        expect(plans.map((p) => p.totalMinutes)).toEqual([30, 55, 117]);
        expect(plans.map((p) => p.label)).toEqual(["La más rápida", "Menos caminata", "Alternativa"]);
        // La más rápida primero también en la lista.
        expect(plans[0].label).toBe("La más rápida");
        // Se piden hasta 4 itinerarios a OTP.
        expect(getUrls()[0]).toContain("numItineraries=4");
    });

    it("passes time and arriveBy to the plan API", async () => {
        const getUrls = mockPlan([itin(1800, 9, 9)]);
        await planTrip({
            fromLat: 1, fromLon: 2, toLat: 3, toLon: 4,
            time: "2026-08-05T10:00:00.000Z",
            arriveBy: true,
        });
        expect(getUrls()[0]).toContain("time=2026-08-05T10%3A00%3A00.000Z");
        expect(getUrls()[0]).toContain("arriveBy=true");
    });

    it("returns an empty array when OTP returns no itineraries", async () => {
        mockPlan([]);
        const plans = await planTrip({ fromLat: 1, fromLon: 2, toLat: 3, toLon: 4 });
        expect(plans).toEqual([]);
    });

    it("handles a failing API call gracefully", async () => {
        globalThis.fetch = mock(async () => new Response("boom", { status: 502 })) as typeof fetch;
        const plans = await planTrip({ fromLat: 1, fromLon: 2, toLat: 3, toLon: 4 });
        expect(plans).toEqual([]);
    });
});

describe("searchPlaces", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => { originalFetch = globalThis.fetch; });
    afterEach(() => { globalThis.fetch = originalFetch; });

    it("returns only geocoded places and never queries app stops", async () => {
        const urls: string[] = [];
        globalThis.fetch = mock(async (url: any) => {
            urls.push(String(url));
            return new Response(JSON.stringify({ data: [{ name: "Gran Vía 1", city: "Bilbao", lat: 43.26, lon: -2.93 }] }), { status: 200, headers: { "Content-Type": "application/json" } });
        }) as typeof fetch;

        const places = await searchPlaces("gran");
        expect(places).toHaveLength(1);
        expect(places[0].kind).toBe("poi");
        expect(places[0].name).toBe("Gran Vía 1");
        expect(places[0].lat).toBeCloseTo(43.26);

        expect(urls.some((u) => u.includes("/api/geocode"))).toBe(true);
        expect(urls.some((u) => u.includes("/api/stops"))).toBe(false);
    });

    it("returns an empty list when geocoding finds nothing", async () => {
        globalThis.fetch = mock(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
        expect(await searchPlaces("zzzz")).toEqual([]);
    });
});

describe("recent places", () => {
    let store: Map<string, string>;

    beforeEach(() => {
        store = new Map();
        (globalThis as any).localStorage = {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
            clear: () => store.clear(),
        };
    });
    afterEach(() => {
        delete (globalThis as any).localStorage;
    });

    it("adds a place to the top and reads it back", () => {
        const place = { id: "p1", name: "Bilbao Termibus", detail: "Gurtubay", lat: 43.26, lon: -2.93, kind: "poi" as const };
        addRecentPlace(place);
        const recent = getRecentPlaces();
        expect(recent[0].id).toBe("p1");
        expect(recent[0].name).toBe("Bilbao Termibus");
    });

    it("does not duplicate the same place and keeps at most 6", () => {
        for (let i = 0; i < 8; i++) {
            addRecentPlace({ id: `p${i}`, name: `Place ${i}`, detail: "", lat: i, lon: i, kind: "poi" as const });
        }
        addRecentPlace({ id: "p3", name: "Place 3", detail: "", lat: 3, lon: 3, kind: "poi" as const });
        const recent = getRecentPlaces();
        expect(recent).toHaveLength(6);
        expect(recent[0].id).toBe("p3");
        expect(recent.filter((p) => p.id === "p3")).toHaveLength(1);
    });
});

describe("getSavedPlaces", () => {
    it("maps favorite stops into places", async () => {
        const { toggleFavoriteStop, removeFavoriteStop } = await import("../../app/favorites");
        await toggleFavoriteStop({ code: "9999", name: "Parada Test", lines: ["A1"], coordinates: { latitude: 43.2, longitude: -2.9 } });
        try {
            const places = await getSavedPlaces();
            const mine = places.find((p) => p.id === "fav-9999");
            expect(mine).toBeDefined();
            expect(mine!.name).toBe("Parada Test");
            expect(mine!.kind).toBe("favorite");
            expect(mine!.lat).toBeCloseTo(43.2);
        } finally {
            await removeFavoriteStop("9999");
        }
    });
});

describe("decode", () => {
    it("decodes a Google polyline into [lon, lat]", () => {
        const coords = decode("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
        expect(coords).toHaveLength(3);
        expect(coords[0][0]).toBeCloseTo(-120.2, 3);
        expect(coords[0][1]).toBeCloseTo(38.5, 3);
    });
});
