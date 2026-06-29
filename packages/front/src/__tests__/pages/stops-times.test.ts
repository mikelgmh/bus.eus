import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

describe("/api/stops-times/[code] endpoint", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it("returns parsed stop times on success", async () => {
        const jsonp = `jsonCallbackParadas({"STATUS":"OK","Resultado":"<PasoParada><linea>A3136</linea><ruta>Bilbao</ruta><e1><minutos>5</minutos></e1><e2><minutos>15</minutos></e2></PasoParada>"})`;
        globalThis.fetch = mock(() => Promise.resolve(new Response(jsonp)));
        const { GET } = await import("../../pages/api/stops-times/[code].ts");
        const res = await GET({ params: { code: "1000" } });
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toHaveLength(1);
        expect(data[0].minutes[0]).toBe(5);
    });

    it("returns empty array when JSON is malformed", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response("invalid response with { no json }")));
        const { GET } = await import("../../pages/api/stops-times/[code].ts");
        const res = await GET({ params: { code: "2000" } });
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual([]);
    });

    it("returns empty array on network failure", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Timeout")));
        const { GET } = await import("../../pages/api/stops-times/[code].ts");
        const res = await GET({ params: { code: "3000" } });
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual([]);
    });
});
