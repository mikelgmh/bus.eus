import { describe, it, expect } from "bun:test";
import { mapItineraryToPlan, type OtpItinerary } from "../../lib/routing";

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
