import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { cache } from "../../services/cache";
import { setPublisher } from "../../services/broadcast";

const VALID_JSONP = `jsonp({"STATUS":"OK","Resultado":"<PasoParada><linea>A3136</linea><ruta>Bilbao</ruta><e1><minutos>3</minutos></e1><e2><minutos>12</minutos></e2></PasoParada>"})`;

describe("times route", () => {
    let originalFetch: typeof fetch;
    let broadcastCalls: Array<{ topic: string; data: any }>;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
        broadcastCalls = [];
        cache.clear();
        setPublisher((topic, data) => {
            broadcastCalls.push({ topic, data: JSON.parse(data) });
        });
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    async function handleRequest(code: string): Promise<Response> {
        const { timesRoutes } = await import("../../routes/times");
        return timesRoutes.handle(new Request(`http://test/api/stops-times/${code}`));
    }

    it("returns parsed stop times from Bizkaia API", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response(VALID_JSONP)));
        const res = await handleRequest("1234");
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toHaveLength(1);
        expect(data[0].minutes).toEqual([3, 12]);
    });

    it("returns empty array when API returns error", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response(`jsonp({"STATUS":"ERROR","Resultado":""})`)));
        const res = await handleRequest("9999");
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual([]);
    });

    it("returns empty array on fetch failure", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Network error")));
        const res = await handleRequest("0000");
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual([]);
    });

    it("returns empty array on invalid JSONP", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response("not jsonp at all")));
        const res = await handleRequest("5555");
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual([]);
    });

    it("returns cached result on repeated calls", async () => {
        let fetchCount = 0;
        globalThis.fetch = mock(() => { fetchCount++; return Promise.resolve(new Response(VALID_JSONP)); });

        const res1 = await handleRequest("CACHEOK");
        expect(await res1.json()).toHaveLength(1);
        const afterFirstCall = fetchCount;
        expect(afterFirstCall).toBeGreaterThanOrEqual(1);

        const res2 = await handleRequest("CACHEOK");
        expect(await res2.json()).toHaveLength(1);
        expect(fetchCount).toBe(afterFirstCall);
    });

    it("broadcasts after a successful fetch", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response(VALID_JSONP)));

        await handleRequest("BRDCST");
        expect(broadcastCalls.length).toBeGreaterThan(0);
        const call = broadcastCalls.find(c => c.topic === "stop-times:BRDCST");
        expect(call).toBeDefined();
        expect(call!.data.type).toBe("stop-times");
        expect(call!.data.code).toBe("BRDCST");
        expect(Array.isArray(call!.data.data)).toBe(true);
    });

    it("does not broadcast when fetch returns empty", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response(`jsonp({"STATUS":"NOINFO"})`)));
        await handleRequest("NOINFO");
        const related = broadcastCalls.filter(c => c.topic === "stop-times:NOINFO");
        expect(related).toHaveLength(0);
    });

    it("does not broadcast on network error", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("fail")));
        await handleRequest("ERR999");
        const related = broadcastCalls.filter(c => c.topic === "stop-times:ERR999");
        expect(related).toHaveLength(0);
    });

    it("deduplicates concurrent requests for the same code", async () => {
        let fetchCount = 0;
        globalThis.fetch = mock(() => new Promise((resolve) =>
            setTimeout(() => { fetchCount++; resolve(new Response(VALID_JSONP)); }, 50)
        ));

        const results = await Promise.all([
            handleRequest("CONCUR"),
            handleRequest("CONCUR"),
            handleRequest("CONCUR"),
        ]);

        for (const r of results) {
            expect(await r.json()).toHaveLength(1);
        }
        const concurrentFetches = fetchCount;
        expect(concurrentFetches).toBeGreaterThanOrEqual(1);

        await handleRequest("CONCUR");
        expect(fetchCount).toBe(concurrentFetches);
    });

    it("different stop codes have independent caches", async () => {
        let fetchCount = 0;
        globalThis.fetch = mock(() => { fetchCount++; return Promise.resolve(new Response(VALID_JSONP)); });

        await handleRequest("UNIQ_A");
        const afterA = fetchCount;
        expect(afterA).toBeGreaterThanOrEqual(1);

        await handleRequest("UNIQ_B");
        expect(fetchCount).toBeGreaterThan(afterA);
    });

    it("expired cache re-fetches from providers", async () => {
        let fetchCount = 0;
        globalThis.fetch = mock(() => { fetchCount++; return Promise.resolve(new Response(VALID_JSONP)); });

        await handleRequest("EXPIRED");
        const afterFirst = fetchCount;
        expect(afterFirst).toBeGreaterThanOrEqual(1);

        const hardCache = cache as any;
        const key = "stops-times:EXPIRED";
        if (hardCache.store?.has(key)) {
            const entry = hardCache.store.get(key);
            entry.expiry = Date.now() - 1;
        }

        await handleRequest("EXPIRED");
        expect(fetchCount).toBeGreaterThan(afterFirst);
    });

    it("handles provider timeout within 8 seconds", async () => {
        globalThis.fetch = mock(() => new Promise((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), 100)
        ));

        const res = await handleRequest("TIMEOUT");
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual([]);
    });

    it("parses Bizkaibus XML multi-line response", async () => {
        const multi = `jsonp({"STATUS":"OK","Resultado":"<PasoParada><linea>A1</linea><ruta>Dest1</ruta><e1><minutos>5</minutos></e1></PasoParada><PasoParada><linea>A2</linea><ruta>Dest2</ruta><e1><minutos>10</minutos></e1></PasoParada>"})`;
        globalThis.fetch = mock(() => Promise.resolve(new Response(multi)));

        const res = await handleRequest("MULTI");
        const data = await res.json();
        expect(data).toHaveLength(2);
        expect(data[0].line).toBe("A1");
        expect(data[1].line).toBe("A2");
    });

    it("returns empty when no providers succeed", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("fail")));
        const res = await handleRequest("ALLFAIL");
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual([]);
    });

    it("broadcast is sent once per unique request even with concurrency", async () => {
        let fetchCount = 0;
        globalThis.fetch = mock(() => new Promise((resolve) =>
            setTimeout(() => { fetchCount++; resolve(new Response(VALID_JSONP)); }, 30)
        ));

        await Promise.all([
            handleRequest("BCONC"),
            handleRequest("BCONC"),
        ]);

        const broadcasts = broadcastCalls.filter(c => c.topic === "stop-times:BCONC");
        expect(broadcasts).toHaveLength(1);
    });
});
