import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

const sampleResponse = `jsonp({'STATUS': 'OK','Consulta':{'Paradas':[
  {'PROVINCIA': '48','DESCRIPCION_PROVINCIA': 'BIZKAIA','MUNICIPIO': '084','DESCRIPCION_MUNICIPIO': 'SESTAO','PARADA': '026','ETIQUETA_PARADA': '48084026','DENOMINACION': 'Urbinaga (Metro)','COORDX': '500573.8000','COORDY': '4794852.0900','CODIGOREDUCIDOPARADA': '3805','PR_CGZONA': '2','DIRECCION': 'junto estaci\u00f3n Metro','LATITUD': '43.3078513196486','LONGITUD': '-2.99364490217689'},
  {'PROVINCIA': '48','DESCRIPCION_PROVINCIA': 'BIZKAIA','MUNICIPIO': '084','DESCRIPCION_MUNICIPIO': 'SESTAO','PARADA': '085','ETIQUETA_PARADA': '48084085','DENOMINACION': 'Resurrecci\u00f3n Mar\u00eda Azkue 33','COORDX': '500573.8000','COORDY': '4794852.0900','CODIGOREDUCIDOPARADA': '6010','PR_CGZONA': '2','DIRECCION': 'junto estaci\u00f3n Metro','LATITUD': '43.289726035068441','LONGITUD': '-2.9951699945459418'},
  {'PROVINCIA': '48','DESCRIPCION_PROVINCIA': 'BIZKAIA','MUNICIPIO': '084','DESCRIPCION_MUNICIPIO': 'SESTAO','PARADA': '012','ETIQUETA_PARADA': '48084012','DENOMINACION': 'Rivas','COORDX': '500525.4000','COORDY': '4795011.0900','CODIGOREDUCIDOPARADA': '0374','PR_CGZONA': '2','DIRECCION': 'frente bajada de G. V\u00eda','LATITUD': '43.307932354169','LONGITUD': '-2.99352158938343'}
]}})`;

describe("TQW API", () => {
    describe("parseTqwResponse", () => {
        it("parses the response correctly", async () => {
            const { parseTqwResponse } = await import("../../services/bizkaibus");
            const result = parseTqwResponse(sampleResponse);
            expect(result).toHaveLength(3);
            expect(result[0].code).toBe("3805");
            expect(result[0].name).toBe("Urbinaga (Metro)");
            expect(result[0].municipality).toBe("SESTAO");
            expect(result[0].latitude).toBe("43.3078513196486");
            expect(result[0].longitude).toBe("-2.99364490217689");
        });

        it("extracts stop 6010 with full name", async () => {
            const { parseTqwResponse } = await import("../../services/bizkaibus");
            const result = parseTqwResponse(sampleResponse);
            const stop = result.find((s: { code: string }) => s.code === "6010");
            expect(stop).toBeDefined();
            expect(stop!.name).toBe("Resurrección María Azkue 33");
            expect(stop!.municipality).toBe("SESTAO");
        });

        it("filters out entries without code", async () => {
            const { parseTqwResponse } = await import("../../services/bizkaibus");
            const noCodeResponse = `jsonp({'STATUS':'OK','Consulta':{'Paradas':[
                {'DENOMINACION':'No Code'},
                {'CODIGOREDUCIDOPARADA':'1234','DENOMINACION':'Has Code'}
            ]}})`;
            const result = parseTqwResponse(noCodeResponse);
            expect(result).toHaveLength(1);
            expect(result[0].code).toBe("1234");
        });

        it("returns empty array when not JSONP", async () => {
            const { parseTqwResponse } = await import("../../services/bizkaibus");
            const result = parseTqwResponse("not jsonp at all");
            expect(result).toEqual([]);
        });

        it("returns empty array on empty response", async () => {
            const { parseTqwResponse } = await import("../../services/bizkaibus");
            const result = parseTqwResponse("jsonp({})");
            expect(result).toEqual([]);
        });

        it("returns empty array on malformed JSON", async () => {
            const { parseTqwResponse } = await import("../../services/bizkaibus");
            const result = parseTqwResponse("jsonp({broken)");
            expect(result).toEqual([]);
        });
    });

    describe("fetchStopsFromTQW", () => {
        let originalFetch: typeof fetch;

        beforeEach(() => {
            originalFetch = globalThis.fetch;
        });

        afterEach(() => {
            globalThis.fetch = originalFetch;
        });

        it("fetches and parses stops successfully", async () => {
            globalThis.fetch = mock(() =>
                Promise.resolve(new Response(sampleResponse))
            );
            const { fetchStopsFromTQW } = await import("../../services/bizkaibus");
            const result = await fetchStopsFromTQW();
            expect(result).toHaveLength(3);
            expect(result[0].name).toBe("Urbinaga (Metro)");
        });

        it("returns empty on fetch failure", async () => {
            globalThis.fetch = mock(() =>
                Promise.resolve(new Response("", { status: 500 }))
            );
            const { fetchStopsFromTQW } = await import("../../services/bizkaibus");
            const result = await fetchStopsFromTQW();
            expect(result).toEqual([]);
        });

        it("returns empty on network error", async () => {
            globalThis.fetch = mock(() => Promise.reject(new Error("Network error")));
            const { fetchStopsFromTQW } = await import("../../services/bizkaibus");
            const result = await fetchStopsFromTQW();
            expect(result).toEqual([]);
        });
    });
});
