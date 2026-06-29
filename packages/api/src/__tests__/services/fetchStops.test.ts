import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

const tqwResponse =
    "jsonp({'STATUS':'OK','Consulta':{'Paradas':[" +
    "{'CODIGOREDUCIDOPARADA':'3805','DENOMINACION':'Urbinaga (Metro)','DESCRIPCION_MUNICIPIO':'SESTAO','LATITUD':'43.307','LONGITUD':'-2.993'}," +
    "{'CODIGOREDUCIDOPARADA':'6010','DENOMINACION':'Resurrecci\u00f3n Mar\u00eda Azkue 33','DESCRIPCION_MUNICIPIO':'SESTAO','LATITUD':'43.289','LONGITUD':'-2.995'}" +
    "]}})";

const noNameResponse =
    "jsonp({'STATUS':'OK','Consulta':{'Paradas':[" +
    "{'CODIGOREDUCIDOPARADA':'9999','DENOMINACION':''}," +
    "{'CODIGOREDUCIDOPARADA':'8888','DENOMINACION':'Real Stop'}" +
    "]}})";

describe("fetchStopsFromTQW", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it("parses TQW response correctly", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response(tqwResponse)));
        const { fetchStopsFromTQW } = await import("../../services/bizkaibus");
        const result = await fetchStopsFromTQW();
        expect(result).toHaveLength(2);
        expect(result[0].code).toBe("3805");
        expect(result[0].name).toBe("Urbinaga (Metro)");
        expect(result[1].code).toBe("6010");
        expect(result[1].name).toBe("Resurrección María Azkue 33");
    });

    it("filters stops without names", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response(noNameResponse)));
        const { fetchStopsFromTQW } = await import("../../services/bizkaibus");
        const result = await fetchStopsFromTQW();
        expect(result).toHaveLength(1);
        expect(result[0].code).toBe("8888");
        expect(result[0].name).toBe("Real Stop");
    });

    it("handles empty TQW response", async () => {
        const emptyResponse = "jsonp({'STATUS':'OK','Consulta':{'Paradas':[]}})";
        globalThis.fetch = mock(() => Promise.resolve(new Response(emptyResponse)));
        const { fetchStopsFromTQW } = await import("../../services/bizkaibus");
        const result = await fetchStopsFromTQW();
        expect(result).toEqual([]);
    });
});
