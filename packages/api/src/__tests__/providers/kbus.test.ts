import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

const KBUS_STOP_TIMES_RESPONSE = JSON.stringify([
    {
        linea: "KBUS1",
        vh_first: { direccion: "Zirkularra", tiempo: 300 },
        vh_second: { direccion: "Zirkularra", tiempo: 900 },
    },
    {
        linea: "KBUS2",
        vh_first: { direccion: "Lasesarre", tiempo: 600 },
    },
]);

const KBUS_PAGE_DATA = JSON.stringify({
    result: {
        data: {
            lineas: {
                edges: [
                    {
                        node: {
                            label: "KBus1",
                            nombre: "ZIRKULARRA",
                            rutas: [{
                                direccion: "ida",
                                nombre: "Ida",
                                paradas: [{
                                    nombre: "Altos Hornos 27",
                                    label: "6095",
                                    coord: { lat: "43.301", lon: "-2.982" },
                                }],
                            }],
                        },
                    },
                ],
            },
        },
    },
});

describe("kbus provider", () => {
    let originalFetch: typeof fetch;
    let fetchCallCount: number;
    let fetchUrls: string[];

    beforeEach(async () => {
        originalFetch = globalThis.fetch;
        fetchCallCount = 0;
        fetchUrls = [];
        const mod = await import("../../providers/kbus/index");
        mod.__resetStopMappingForTest();
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    async function getProvider() {
        const { kbusProvider } = await import("../../providers/kbus/index");
        return kbusProvider;
    }

    it("has correct id and name", async () => {
        const p = await getProvider();
        expect(p.id).toBe("kbus");
        expect(p.name).toBe("Kbus");
    });

    function mockWithCalls(pageDataResponse: string, stopTimesResponse?: string) {
        let hasReturnedPageData = false;
        globalThis.fetch = mock((url: string) => {
            if (!hasReturnedPageData) {
                hasReturnedPageData = true;
                return Promise.resolve(new Response(pageDataResponse));
            }
            if (stopTimesResponse) {
                return Promise.resolve(new Response(stopTimesResponse));
            }
            return Promise.resolve(new Response("[]"));
        });
    }

    it("fetchStopTimes returns parsed times from kbus API", async () => {
        mockWithCalls(KBUS_PAGE_DATA, KBUS_STOP_TIMES_RESPONSE);
        const p = await getProvider();
        const result = await p.fetchStopTimes("Altos Hornos 27");
        expect(result.length).toBeGreaterThan(0);
        expect(result[0].line).toBe("KBUS1");
        expect(result[0].destiny).toBe("Zirkularra");
        expect(result[0].minutes[0]).toBe(5); // 300 seconds = 5 minutes
    });

    it("fetchStopTimes returns empty for unknown stop", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response(KBUS_PAGE_DATA)));
        const p = await getProvider();
        const result = await p.fetchStopTimes("NonExistentStop");
        expect(result).toEqual([]);
    });

    it("fetchStopTimes handles API error gracefully", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Network error")));
        const p = await getProvider();
        const result = await p.fetchStopTimes("Altos Hornos 27");
        expect(result).toEqual([]);
    });

    it("fetchStopTimes filters out invalid tiempos (over 24h)", async () => {
        const invalidData = JSON.stringify([
            { linea: "L1", vh_first: { direccion: "Dest", tiempo: 999999 } },
        ]);
        mockWithCalls(KBUS_PAGE_DATA, invalidData);
        const p = await getProvider();
        const result = await p.fetchStopTimes("Altos Hornos 27");
        expect(result).toEqual([]);
    });

    it("parses vh_second minutes correctly", async () => {
        mockWithCalls(KBUS_PAGE_DATA, KBUS_STOP_TIMES_RESPONSE);
        const p = await getProvider();
        const result = await p.fetchStopTimes("Altos Hornos 27");
        const kbus1 = result.find((r) => r.line === "KBUS1");
        expect(kbus1).toBeDefined();
        expect(kbus1!.minutes[1]).toBe(15);
    });
});
