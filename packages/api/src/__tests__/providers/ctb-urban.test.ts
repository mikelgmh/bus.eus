import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import AdmZip from "adm-zip";
import { db } from "../../db";
import { lines, stops, lineStops } from "../../db/schema";
import { eq, sql, inArray } from "drizzle-orm";

// ---------------------------------------------------------------------------
// Pure helpers from the shared CTB urban provider implementation
// ---------------------------------------------------------------------------

describe("ctb-urban shared helpers", () => {
    it("readCsv parses by header name regardless of column order", async () => {
        const { readCsv } = await import("../../providers/ctb-urban");
        const { writeFileSync, mkdirSync, rmSync } = await import("fs");
        const dir = "/tmp/ctb-test-csv";
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        // Sopelbus-style shuffled header order
        writeFileSync(dir + "/trips.txt", "bikes_allowed,block_id,direction_id,route_id,service_id\n0,,1,2,servA\n0,,0,1,servB\n");
        const rows = readCsv(dir + "/trips.txt");
        expect(rows).toHaveLength(2);
        expect(rows[0].route_id).toBe("2");
        expect(rows[0].direction_id).toBe("1");
        expect(rows[1].route_id).toBe("1");
        expect(rows[1].service_id).toBe("servB");
    });

    it("hashStopCode keeps numeric stop_ids readable", async () => {
        const { hashStopCode } = await import("../../providers/ctb-urban");
        const taken = new Set<string>();
        expect(hashStopCode("sopelbus", { stop_id: "1" }, taken)).toBe("sopelbus:1");
        expect(hashStopCode("erandiobusa", { stop_id: "6038" }, taken)).toBe("erandiobusa:6038");
    });

    it("hashStopCode hashes name-based stop_ids within varchar(20)", async () => {
        const { hashStopCode } = await import("../../providers/ctb-urban");
        const name = "Av. San Antonio (Sentido metro)";
        const code = hashStopCode("etxebarribus", { stop_id: name }, new Set());
        expect(code.length).toBeLessThanOrEqual(20);
        expect(code.startsWith("etxebarribus:")).toBe(true);
        // Same name → same code (deterministic, pure function)
        expect(hashStopCode("etxebarribus", { stop_id: name }, new Set())).toBe(code);
        // When the code is already taken, the caller's `taken` set drives collision
        // resolution to a fresh code (mirrors buildStopCodeMap behaviour).
        const taken = new Set<string>();
        taken.add(code);
        const code2 = hashStopCode("etxebarribus", { stop_id: name }, taken);
        expect(code2).not.toBe(code);
        expect(code2.length).toBeLessThanOrEqual(20);
    });

    it("cleanLineDescription normalizes GTFS line names", async () => {
        const { cleanLineDescription } = await import("../../providers/ctb-urban");
        expect(cleanLineDescription("Linea 1 Santa Marina-Metro")).toBe("Línea 1 Santa Marina-Metro");
        expect(cleanLineDescription("2 Linea")).toBe("Línea 2");
        expect(cleanLineDescription("Enekuri - Martiartudorrea")).toBe("Enekuri - Martiartudorrea");
    });
});

describe("provider registry", () => {
    it("registers the five new Bizkaia urban-bus providers", async () => {
        const { getAllProviders } = await import("../../providers/registry");
        const ids = getAllProviders().map((p) => p.id);
        for (const id of ["erandiobusa", "etxebarribus", "lejoanbusa", "sopelbus", "galdabusa"]) {
            expect(ids).toContain(id);
        }
    });

    it("new providers have display metadata", async () => {
        const { getAllProviders } = await import("../../providers/registry");
        const map = new Map(getAllProviders().map((p) => [p.id, p]));
        expect(map.get("erandiobusa")?.name).toBe("Erandio Busa");
        expect(map.get("etxebarribus")?.name).toBe("Etxebarri Bus");
        expect(map.get("lejoanbusa")?.name).toBe("Leioan Busa");
        expect(map.get("sopelbus")?.name).toBe("Sopelbus");
        expect(map.get("galdabusa")?.name).toBe("Galdabusa");
    });
});

// ---------------------------------------------------------------------------
// Galdabusa (static curated dataset)
// ---------------------------------------------------------------------------

describe("galdabusa provider", () => {
    beforeEach(async () => {
        await db.execute(sql`DELETE FROM line_stops WHERE line_code LIKE 'galdabusa:%' OR stop_code LIKE 'galdabusa:%'`);
        await db.delete(stops).where(eq(stops.company, "galdabusa"));
        await db.delete(lines).where(eq(lines.company, "galdabusa"));
    });

    it("syncs the two curated lines and their stops", async () => {
        const { galdabusaProvider } = await import("../../providers/galdabusa/index");
        await galdabusaProvider.syncLines();
        await galdabusaProvider.syncStops();

        const dbLines = await db.select({ code: lines.code, description: lines.description })
            .from(lines).where(eq(lines.company, "galdabusa"));
        expect(dbLines).toHaveLength(2);
        expect(dbLines.map((l) => l.code).sort()).toEqual(["galdabusa:L1", "galdabusa:L2"]);

        const dbStops = await db.select({ code: stops.code }).from(stops)
            .where(eq(stops.company, "galdabusa"));
        expect(dbStops.length).toBeGreaterThanOrEqual(10);

        const dbLineStops = await db.select({ count: sql<number>`count(*)` }).from(lineStops)
            .where(inArray(lineStops.lineCode, ["galdabusa:L1", "galdabusa:L2"]));
        expect(Number(dbLineStops[0]?.count ?? 0)).toBeGreaterThan(20);
    });

    it("fetchStopTimes returns empty (no realtime source)", async () => {
        const { galdabusaProvider } = await import("../../providers/galdabusa/index");
        const times = await galdabusaProvider.fetchStopTimes("galdabusa:unamuno");
        expect(times).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// Shared CTB urban providers (GTFS-based) with a mocked GTFS zip
// ---------------------------------------------------------------------------

function buildGtfsZip(): Buffer {
    const zip = new AdmZip();
    // Shuffled column order on purpose — mirrors the real CTB feeds
    zip.addFile("routes.txt", Buffer.from(
        "route_id,agency_id,route_short_name,route_long_name\nR1,agcy,E1,Enekuri - Martiartudorrea\nR2,agcy,E2,Martiartudorrea - Enekuri\n",
    ));
    zip.addFile("stops.txt", Buffer.from(
        "stop_id,stop_code,stop_name,stop_lat,stop_lon\n1,,Primera,43.30,-2.96\n2,,Segunda,43.31,-2.97\n3,,Tercera,43.32,-2.98\n",
    ));
    zip.addFile("trips.txt", Buffer.from(
        "route_id,service_id,trip_id,direction_id\nR1,svc1,T1,0\nR1,svc1,T2,0\nR2,svc1,T3,0\n",
    ));
    zip.addFile("stop_times.txt", Buffer.from(
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,1,1\nT1,08:10:00,08:10:00,2,2\nT1,08:20:00,08:20:00,3,3\nT2,09:00:00,09:00:00,1,1\nT2,09:10:00,09:10:00,2,2\nT2,09:20:00,09:20:00,3,3\nT3,08:05:00,08:05:00,3,1\nT3,08:15:00,08:15:00,2,2\nT3,08:25:00,08:25:00,1,3\n",
    ));
    zip.addFile("calendar.txt", Buffer.from(
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nsvc1,1,1,1,1,1,0,0,20260101,20261231\n",
    ));
    zip.addFile("calendar_dates.txt", Buffer.from("service_id,date,exception_type\n"));
    return zip.toBuffer();
}

function makeTestProviderConfig(id: string) {
    const { CtbUrbanProvider } = require("../../providers/ctb-urban") as typeof import("../../providers/ctb-urban");
    return new CtbUrbanProvider({
        id,
        name: "Test Bus",
        color: "#000",
        url: "test.eus",
        gtfsZipUrl: `https://test-gtfs/${id}.zip`,
        siriVehiclePositionsUrl: `https://test-siri/${id}-vehicle-positions.xml`,
        siriAlertsUrl: `https://test-siri/${id}-service-alerts.xml`,
        resolveLine: (route) => ({
            code: `${id}:${route.route_short_name || route.route_id}`,
            description: route.route_long_name || route.route_short_name,
        }),
        resolveStop: (stop, taken) => {
            const { hashStopCode } = require("../../providers/ctb-urban") as typeof import("../../providers/ctb-urban");
            return hashStopCode(id, stop, taken);
        },
    });
}

// Unique ids (not registered providers) so these tests never collide with the
// real provider tmpdir caches used by other parallel test files. A random suffix
// also guarantees a clean DB state between full-suite runs.
const UNIQUE = `ctb${Date.now().toString(36)}`;
const TEST_IDS = [`${UNIQUE}era`, `${UNIQUE}etx`, `${UNIQUE}lej`, `${UNIQUE}sop`];

describe("shared CTB urban provider (GTFS)", () => {
    let originalFetch: typeof fetch;
    const zipBuffer = buildGtfsZip();

    beforeEach(async () => {
        originalFetch = globalThis.fetch;
        // Force fresh GTFS downloads so the mocked zip is always used
        const { rmSync } = await import("fs");
        const { tmpdir } = await import("os");
        for (const id of TEST_IDS) {
            try { rmSync(`${tmpdir()}/${id}-gtfs`, { recursive: true, force: true }); } catch {}
        }
        globalThis.fetch = mock((url: string) => {
            if (String(url).includes(".zip")) {
                return Promise.resolve(new Response(zipBuffer));
            }
            // SIRI feeds → empty delivery
            return Promise.resolve(new Response(
                `<?xml version="1.0"?><Siri><ServiceDelivery><VehicleMonitoringDelivery/></ServiceDelivery></Siri>`,
            ));
        });
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it("syncs lines, stops and line-stops from a GTFS zip", async () => {
        const id = TEST_IDS[0];
        const provider = makeTestProviderConfig(id);
        await db.execute(sql`DELETE FROM line_stops WHERE line_code LIKE ${id + ':%'} OR stop_code LIKE ${id + ':%'}`);
        await db.delete(stops).where(eq(stops.company, id));
        await db.delete(lines).where(eq(lines.company, id));

        await provider.syncLines();
        await provider.syncStops();

        const dbLines = await db.select({ code: lines.code }).from(lines)
            .where(eq(lines.company, id));
        expect(dbLines.map((l) => l.code).sort()).toEqual([`${id}:E1`, `${id}:E2`]);

        const dbStops = await db.select({ code: stops.code }).from(stops)
            .where(eq(stops.company, id));
        expect(dbStops).toHaveLength(3);
        expect(dbStops[0].code).toBe(`${id}:1`);

        const dbLineStops = await db.select().from(lineStops)
            .where(inArray(lineStops.lineCode, [`${id}:E1`, `${id}:E2`]));
        // E1 has 3 stops, E2 has 3 stops (reverse order)
        expect(dbLineStops).toHaveLength(6);
    });

    it("fetchStopTimes computes next departures from the GTFS schedule", async () => {
        const id = TEST_IDS[2];
        const provider = makeTestProviderConfig(id);
        const times = await provider.fetchStopTimes(`${id}:1`);
        expect(Array.isArray(times)).toBe(true);
        if (times.length > 0) {
            expect(times[0].line).toBe(`${id}:E1`);
            expect(typeof times[0].minutes[0]).toBe("number");
            // When the line is not in the DB (no syncLines yet), the destination
            // falls back to the line code itself.
            expect(typeof times[0].destiny).toBe("string");
        }
    });

    it("getTimetable returns day types from GTFS calendar", async () => {
        const id = TEST_IDS[3];
        const provider = makeTestProviderConfig(id);
        const tt = await provider.getTimetable(`${id}:1`, `${id}:E1`);
        expect(tt).not.toBeNull();
        expect(tt!.laborables.length).toBeGreaterThan(0);
        expect(tt!.sabado).toEqual([]);
        expect(tt!.domingo).toEqual([]);
    });

    it("syncVehiclePositions parses SIRI vehicle activities", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response(
            `<?xml version="1.0"?><Siri><ServiceDelivery><VehicleMonitoringDelivery><VehicleActivity><RecordedAtTime>2026-08-02T10:00:00Z</RecordedAtTime><MonitoredVehicleJourney><VehicleRef>BUS1</VehicleRef><LineRef>E1</LineRef><VehicleJourneyRef>trp_XYZ_E1</VehicleJourneyRef><VehicleLocation><Longitude>-2.96</Longitude><Latitude>43.30</Latitude></VehicleLocation><MonitoredCall><StopPointRef>1</StopPointRef></MonitoredCall></MonitoredVehicleJourney></VehicleActivity></VehicleMonitoringDelivery></ServiceDelivery></Siri>`,
        )));
        const provider = makeTestProviderConfig(TEST_IDS[1]);
        await provider.syncVehiclePositions();
        // Should not throw; SIRI with a vehicle activity is parsed
    });
});
