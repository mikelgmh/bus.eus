import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

describe("times route", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    async function handleRequest(code: string): Promise<Response> {
        const { timesRoutes } = await import("../../routes/times");
        return timesRoutes.handle(new Request(`http://test/api/stops-times/${code}`));
    }

    it("returns parsed stop times from Bizkaia API", async () => {
        const jsonpResponse = `jsonCallbackParadas({"STATUS":"OK","Resultado":"<PasoParada><linea>A3136</linea><ruta>Bilbao</ruta><e1><minutos>3</minutos></e1><e2><minutos>12</minutos></e2></PasoParada>"})`;
        globalThis.fetch = mock(() => Promise.resolve(new Response(jsonpResponse)));
        const res = await handleRequest("1234");
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toHaveLength(1);
        expect(data[0].minutes).toEqual([3, 12]);
    });

    it("returns empty array when API returns error", async () => {
        const jsonpResponse = `jsonCallbackParadas({"STATUS": "ERROR", "Resultado": ""})`;
        globalThis.fetch = mock(() => Promise.resolve(new Response(jsonpResponse)));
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
});
