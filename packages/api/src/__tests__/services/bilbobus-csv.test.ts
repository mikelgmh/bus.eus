import { describe, it, expect, beforeEach, mock, afterEach } from "bun:test";

const VALID_CSV = `Codigo linea;Descripcion linea;Codigo parada;Nombre parada;Minutos espera
01;ARANGOITI - PLAZA CIRCULAR;001;PLAZA CIRCULAR;5
88;INDAUTXU - CASTREJANA;8508;CASTREJANA 66;12
88;INDAUTXU - CASTREJANA;8601;IND AUTXU;3`;

const EMPTY_CSV = `Codigo linea;Descripcion linea;Codigo parada;Nombre parada;Minutos espera`;

const MALFORMED_CSV = `not,a,csv,at,all`;

describe("bilbobus CSV parsing", () => {
    let mod: any;

    beforeEach(async () => {
        mod = await import("../../providers/bilbobus/index");
        mod._resetStopTimesCache();
        const originalFetch = globalThis.fetch;
        globalThis.fetch = originalFetch; // restore after reset
    });

    it("parses valid CSV correctly", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(VALID_CSV))
        );
        const result = await mod.bilbobusProvider.fetchStopTimes("8508");
        expect(result.length).toBeGreaterThan(0);
        expect(result[0].line).toBe("88");
        expect(result[0].destiny).toBe("CASTREJANA");
        expect(result[0].minutes[0]).toBe(12);
    });

    it("returns empty for unknown stop", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(VALID_CSV))
        );
        const result = await mod.bilbobusProvider.fetchStopTimes("99999");
        expect(result).toEqual([]);
    });

    it("handles empty CSV gracefully", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(EMPTY_CSV))
        );
        const result = await mod.bilbobusProvider.fetchStopTimes("8508");
        expect(result).toEqual([]);
    });

    it("handles malformed CSV gracefully", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(MALFORMED_CSV))
        );
        const result = await mod.bilbobusProvider.fetchStopTimes("8508");
        expect(result).toEqual([]);
    });

    it("handles HTTP error gracefully", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response("", { status: 503 }))
        );
        const result = await mod.bilbobusProvider.fetchStopTimes("8508");
        expect(result).toEqual([]);
    });
});
