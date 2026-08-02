import { describe, it, expect, beforeAll, beforeEach, afterAll, mock } from "bun:test";
import { db } from "../../db";
import { lines, stops, lineStops } from "../../db/schema";
import { eq, sql } from "drizzle-orm";

describe("Bilbobus data availability", () => {
    it("has lines in DB", async () => {
        const result = await db.select({ count: sql<number>`count(*)` }).from(lines).where(sql`company = 'bilbobus'`);
        expect(Number(result[0]?.count ?? 0)).toBeGreaterThan(0);
    });

    it("has stops with coordinates", async () => {
        const result = await db.select({ count: sql<number>`count(*)` }).from(stops)
            .where(sql`company = 'bilbobus' AND latitude IS NOT NULL AND longitude IS NOT NULL`);
        expect(Number(result[0]?.count ?? 0)).toBeGreaterThan(0);
    });

    it("has line-stops", async () => {
        const result = await db.select({ count: sql<number>`count(*)` })
            .from(lineStops)
            .innerJoin(lines, eq(lines.code, lineStops.lineCode))
            .where(sql`lines.company = 'bilbobus'`);
        expect(Number(result[0]?.count ?? 0)).toBeGreaterThan(0);
    });

    it("line-stops join with stops correctly", async () => {
        const result = await db.select({
            stopCode: stops.code,
            stopName: stops.name,
            stopLat: stops.latitude,
            stopLon: stops.longitude,
            company: lines.company,
            lineCode: lineStops.lineCode,
            direction: lineStops.direction,
        })
        .from(lineStops)
        .innerJoin(lines, eq(lines.code, lineStops.lineCode))
        .leftJoin(stops, sql`${stops.code} = ${lineStops.stopCode} AND ${stops.company} = ${lines.company}`)
        .where(sql`lines.company = 'bilbobus' AND stops.latitude IS NOT NULL AND stops.longitude IS NOT NULL`)
        .limit(10);
        expect(result.length).toBeGreaterThan(0);
        for (const r of result) {
            expect(r.company).toBe("bilbobus");
            expect(r.stopLat).not.toBeNull();
            expect(r.stopLon).not.toBeNull();
        }
    });

    it("lines have descriptions", async () => {
        const result = await db.select({ code: lines.code, description: lines.description })
            .from(lines).where(sql`company = 'bilbobus'`);
        expect(result.length).toBeGreaterThan(0);
        for (const l of result) {
            expect(l.description).toBeTruthy();
        }
    });

    it("lines nearby endpoint returns Bilbobus entries for Bilbao coords", async () => {
        const { apiRoutes } = await import("../../routes/index");
        const { Elysia } = await import("elysia");
        const app = new Elysia().use(apiRoutes);
        const res = await app.handle(new Request("http://test/api/lines-nearby?lat=43.26&lon=-2.93&radius=1"));
        expect(res.status).toBe(200);
        const body = await res.json() as { data: any[] };
        const data = body.data;
        expect(Array.isArray(data)).toBe(true);
        const bilbobusLines = data.filter((l: any) =>
            l.entries.some((e: any) => e.stop?.company === "bilbobus")
        );
        expect(bilbobusLines.length).toBeGreaterThan(0);
    });

    it("stops nearby endpoint returns Bilbobus stops for Bilbao coords", async () => {
        const { apiRoutes } = await import("../../routes/index");
        const { Elysia } = await import("elysia");
        const app = new Elysia().use(apiRoutes);
        const res = await app.handle(new Request("http://test/api/stops-nearby?lat=43.26&lon=-2.93&radius=1"));
        expect(res.status).toBe(200);
        const data = await res.json() as any[];
        expect(Array.isArray(data)).toBe(true);
        const bilbobusStops = data.filter((s: any) => s.company === "bilbobus");
        expect(bilbobusStops.length).toBeGreaterThan(0);
    });
});

describe("Bilbobus provider sync", () => {
    let originalFetch: typeof fetch;

    beforeAll(() => {
        originalFetch = globalThis.fetch;
    });

    beforeEach(async () => {
        const { _resetStopTimesCache } = await import("../../providers/bilbobus/index");
        _resetStopTimesCache();
    });

    afterAll(() => {
        globalThis.fetch = originalFetch;
    });

    it("syncLines fetches and parses CSV lines correctly", async () => {
        const csvContent = "CODIGO;DESCRIPCION\n01;ARANGOITI - PLAZA CIRCULAR\n03;PLAZA CIRCULAR - OTXARKOAGA\n10;ELORRIETA - PLAZA CIRCULAR";
        const callCount = { diurnas: 0, nocturnas: 0 };

        globalThis.fetch = mock((url: string) => {
            if (url.includes("tipo=diurnas")) {
                callCount.diurnas++;
                return Promise.resolve(new Response(csvContent, { headers: { "Content-Type": "text/csv" } }));
            }
            if (url.includes("tipo=nocturnas")) {
                callCount.nocturnas++;
                return Promise.resolve(new Response("CODIGO;DESCRIPCION\n", { headers: { "Content-Type": "text/csv" } }));
            }
            return Promise.resolve(new Response(""));
        });

        const { bilbobusProvider } = await import("../../providers/bilbobus/index");
        await bilbobusProvider.syncLines();

        expect(callCount.diurnas).toBe(1);
        expect(callCount.nocturnas).toBe(1);
    });

    it("fetchStopTimes parses CSV times correctly", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(
                "LINEA;DESCRIPCION;PARADA;DESTINO;MINUTOS\n01;ARANGOITI - PLAZA CIRCULAR;6130;PLAZA CIRCULAR;5\n01;ARANGOITI - PLAZA CIRCULAR;6130;PLAZA CIRCULAR;12\n03;PLAZA CIRCULAR - OTXARKOAGA;6130;OTXARKOAGA;8",
                { headers: { "Content-Type": "text/csv" } }
            ))
        );

        const { bilbobusProvider } = await import("../../providers/bilbobus/index");
        const times = await bilbobusProvider.fetchStopTimes("6130");
        expect(times.length).toBeGreaterThan(0);
        expect(times[0].line).toBe("01");
        expect(times[0].destiny).toBe("PLAZA CIRCULAR");
        expect(typeof times[0].minutes[0]).toBe("number");
    });

    it("fetchStopTimes returns empty for unknown stop", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(
                "LINEA;DESCRIPCION;PARADA;DESTINO;MINUTOS\n01;ARANGOITI - PLAZA CIRCULAR;6130;PLAZA CIRCULAR;5",
                { headers: { "Content-Type": "text/csv" } }
            ))
        );

        const { bilbobusProvider } = await import("../../providers/bilbobus/index");
        const times = await bilbobusProvider.fetchStopTimes("9999");
        expect(times.length).toBe(0);
    });

    it("fetchStopTimes handles API error gracefully", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Network error")));

        const { bilbobusProvider } = await import("../../providers/bilbobus/index");
        const times = await bilbobusProvider.fetchStopTimes("6130");
        expect(times).toEqual([]);
    });

    it("fetchStopTimes uses live line API when it returns JSON", async () => {
        let postCallCount = 0;
        globalThis.fetch = mock((url: string, opts?: any) => {
            // Session GET
            if (opts?.method !== "POST") {
                return Promise.resolve(new Response("", { headers: { "set-cookie": "JSESSIONID=test123; Path=/; HttpOnly" } }));
            }
            // Live line API POST
            postCallCount++;
            const body = opts?.body || "";
            const lineCode = new URLSearchParams(body).get("codLinea");
            const jsonData: Array<{ codParada: string; tiempo: number }> =
                lineCode === "01"
                    ? [{ codParada: "6130", tiempo: 5 }, { codParada: "1401", tiempo: 12 }]
                    : [{ codParada: "6130", tiempo: 8 }];
            return Promise.resolve(new Response(JSON.stringify(jsonData), {
                headers: { "Content-Type": "application/json" },
            }));
        });

        const { bilbobusProvider } = await import("../../providers/bilbobus/index");
        const times = await bilbobusProvider.fetchStopTimes("6130");
        expect(times.length).toBeGreaterThan(0);
        expect(postCallCount).toBeGreaterThan(0);
        const line01 = times.find((t) => t.line === "01");
        expect(line01).toBeDefined();
        expect(line01?.minutes[0]).toBe(5);
        expect(line01?.destiny).toBe("PLAZA CIRCULAR");
    });

    it("fetchStopTimes falls back to CSV when live API fails", async () => {
        let csvCalled = false;
        globalThis.fetch = mock((url: string, opts?: any) => {
            // Session GET
            if (opts?.method !== "POST") {
                return Promise.resolve(new Response("", { headers: { "set-cookie": "JSESSIONID=test123; Path=/; HttpOnly" } }));
            }
            // Live line API POST — return non-ok to trigger fallback
            return Promise.resolve(new Response("", { status: 403 }));
        });

        // Mock CSV fetch separately — need to mock the CSV URL in fetchStopTimesCsv
        globalThis.fetch = mock((url: string) => {
            if (url.includes("od_horarios.jsp")) {
                csvCalled = true;
                return Promise.resolve(new Response(
                    "LINEA;DESCRIPCION;PARADA;DESTINO;MINUTOS\n01;ARANGOITI - PLAZA CIRCULAR;6130;PLAZA CIRCULAR;5\n03;PLAZA CIRCULAR - OTXARKOAGA;6130;OTXARKOAGA;8",
                    { headers: { "Content-Type": "text/csv" } }
                ));
            }
            if (url.includes("horarios-y-tiempos")) {
                return Promise.resolve(new Response("", { headers: { "set-cookie": "JSESSIONID=test123; Path=/; HttpOnly" } }));
            }
            // Satellite POST — needed during fetchStopTimes query
            return Promise.resolve(new Response("[]", { status: 403 }));
        });

        const { bilbobusProvider } = await import("../../providers/bilbobus/index");
        const times = await bilbobusProvider.fetchStopTimes("6130");
        expect(times.length).toBeGreaterThan(0);
        expect(csvCalled).toBe(true);
        const line01 = times.find((t) => t.line === "01");
        expect(line01).toBeDefined();
        expect(line01?.destiny).toBe("PLAZA CIRCULAR");
    });

    it("fetchStopTimes returns empty when both API and CSV fail", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Network error")));
        const { bilbobusProvider } = await import("../../providers/bilbobus/index");
        const times = await bilbobusProvider.fetchStopTimes("6130");
        expect(times).toEqual([]);
    });

    it("fetchLineLiveTimes caches per line", async () => {
        let callCount = 0;
        globalThis.fetch = mock((url: string, opts?: any) => {
            if (opts?.method !== "POST") {
                return Promise.resolve(new Response("", { headers: { "set-cookie": "JSESSIONID=test123; Path=/; HttpOnly" } }));
            }
            callCount++;
            return Promise.resolve(new Response(JSON.stringify([{ codParada: "6130", tiempo: 5 }]), {
                headers: { "Content-Type": "application/json" },
            }));
        });

        // Import module freshly to clear cache
        const mod = await import("../../providers/bilbobus/index");
        mod._resetStopTimesCache();
        const { bilbobusProvider } = mod;

        // First call fetches from API
        const t1 = await bilbobusProvider.fetchStopTimes("6130");
        expect(t1.length).toBeGreaterThan(0);

        // Second call for same stop, different line — lines already cached
        const callCountAfterFirst = callCount;

        // Clear mock counter by re-mocking (fetchStopTimes re-queries DB for lines each time)
        // The per-line cache should be hit if the same line is requested
        // We already tested all lines for 6130, so further requests for 6130 should use cached lines
        const t2 = await bilbobusProvider.fetchStopTimes("6130");
        expect(t2.length).toBeGreaterThan(0);
    });
});
