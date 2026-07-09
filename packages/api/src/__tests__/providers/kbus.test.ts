import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

const KBUS_STOP_TIMES_RESPONSE = JSON.stringify([
    {
        linea: "CIRCULAR",
        vh_first: { direccion: "Zirkularra", tiempo: 300 },
        vh_second: { direccion: "Zirkularra", tiempo: 900 },
    },
    {
        linea: "L2",
        vh_first: { direccion: "Lasesarre", tiempo: 600 },
        vh_second: { direccion: "Lasesarre", tiempo: 1200 },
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
                                paradas: [
                                    { nombre: "Altos Hornos 27", label: "6095", coord: { lat: "43.301", lon: "-2.982" } },
                                    { nombre: "Altos Hornos 1", label: "6100", coord: { lat: "43.296", lon: "-2.979" } },
                                ],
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

    beforeEach(async () => {
        originalFetch = globalThis.fetch;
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

    it("mergeLineCode maps S-H and S-AH to ZIRKULARRA", async () => {
        const mod = await import("../../providers/kbus/index");
        expect(mod.mergeLineCode?.("S-H")).toBe("ZIRKULARRA");
        expect(mod.mergeLineCode?.("S-AH")).toBe("ZIRKULARRA");
        expect(mod.mergeLineCode?.("ER-LA")).toBe("ER-LA");
        expect(mod.mergeLineCode?.("CA-KA")).toBe("CA-KA");
    });

    it("lineDirection returns correct directions", async () => {
        const mod = await import("../../providers/kbus/index");
        expect(mod.lineDirection?.("S-H")).toBe("ida");
        expect(mod.lineDirection?.("H")).toBe("ida");
        expect(mod.lineDirection?.("S-AH")).toBe("vuelta");
        expect(mod.lineDirection?.("AH")).toBe("vuelta");
        expect(mod.lineDirection?.("ER-LA")).toBe("ida");
    });

    it("mergeDescription returns proper descriptions", async () => {
        const mod = await import("../../providers/kbus/index");
        expect(mod.mergeDescription?.("S-H", "")).toBe("Zirkularra / Circular");
        expect(mod.mergeDescription?.("S-AH", "")).toBe("Zirkularra / Circular");
        expect(mod.mergeDescription?.("ER-LA", "Errekatxo/El Regato - Lasesarre")).toBe("Errekatxo/El Regato - Lasesarre");
    });

    it("fetchStopTimes returns parsed times from kbus API", async () => {
        let callCount = 0;
        globalThis.fetch = mock((url: string) => {
            callCount++;
            // First call: page-data for stop mapping
            if (callCount === 1) return Promise.resolve(new Response(KBUS_PAGE_DATA));
            // Second call: stop times API
            return Promise.resolve(new Response(KBUS_STOP_TIMES_RESPONSE));
        });

        const p = await getProvider();
        const result = await p.fetchStopTimes("Altos Hornos 27");

        expect(result.length).toBeGreaterThan(0);
        // First result: CIRCULAR line with 300 seconds = 5 minutes
        expect(result[0].line).toBe("CIRCULAR");
        expect(result[0].destiny).toBe("Zirkularra");
        expect(result[0].minutes[0]).toBe(5);
        expect(result[0].minutes[1]).toBe(15); // 900 seconds = 15 minutes
        // Second result: L2 line
        expect(result[1].line).toBe("L2");
        expect(result[1].destiny).toBe("Lasesarre");
        expect(result[1].minutes[0]).toBe(10); // 600 seconds = 10 minutes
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
        let callCount = 0;
        globalThis.fetch = mock(() => {
            callCount++;
            return callCount === 1
                ? Promise.resolve(new Response(KBUS_PAGE_DATA))
                : Promise.resolve(new Response(invalidData));
        });
        const p = await getProvider();
        const result = await p.fetchStopTimes("Altos Hornos 27");
        expect(result).toEqual([]);
    });

    it("returns empty when stop mapping fails to load", async () => {
        // Mock: page-data returns invalid JSON
        globalThis.fetch = mock(() => Promise.resolve(new Response("invalid json")));
        const p = await getProvider();
        const result = await p.fetchStopTimes("Altos Hornos 27");
        expect(result).toEqual([]);
    });

    it("loads stop mapping correctly from page-data", async () => {
        let callIdx = 0;
        globalThis.fetch = mock(() => {
            callIdx++;
            if (callIdx === 1) return Promise.resolve(new Response(KBUS_PAGE_DATA));
            return Promise.resolve(new Response(KBUS_STOP_TIMES_RESPONSE));
        });
        const p = await getProvider();
        const result = await p.fetchStopTimes("Altos Hornos 27");
        expect(result.length).toBeGreaterThan(0);
    });

    it("parses vh_second minutes correctly", async () => {
        let callCount = 0;
        globalThis.fetch = mock(() => {
            callCount++;
            return callCount === 1
                ? Promise.resolve(new Response(KBUS_PAGE_DATA))
                : Promise.resolve(new Response(KBUS_STOP_TIMES_RESPONSE));
        });
        const p = await getProvider();
        const result = await p.fetchStopTimes("Altos Hornos 27");
        // CIRCULAR has vh_second with 900 seconds = 15 minutes
        const circular = result.find((r) => r.line === "CIRCULAR");
        expect(circular).toBeDefined();
        expect(circular!.minutes[1]).toBe(15);
    });
});
