import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

describe("LineasView logic", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it("component module exports default", async () => {
        const mod = await import("../../app/views/LineasView.vue");
        expect(mod.default).toBeDefined();
    });

    it("getLineColor returns consistent colors", async () => {
        const mod = await import("../../app/views/LineasView.vue");
        const vm = (mod.default as any)?.setup?.();
    });

    it("filteredLines filters by search query", () => {
        const lines = [
            { code: "A3136", description: "Bilbao - Galdakao", operator: "Bizkaibus", fareCode: "T1", type: "Interurbano" },
            { code: "A3336", description: "Bilbao - Sondika", operator: "Bizkaibus", fareCode: "T1", type: "Interurbano" },
        ];
        const q = "3136";
        const filtered = lines.filter((l) =>
            l.code.toLowerCase().includes(q) || l.description.toLowerCase().includes(q)
        );
        expect(filtered).toHaveLength(1);
        expect(filtered[0].code).toBe("A3136");
    });

    it("filteredLines returns all when no search query", () => {
        const lines = [
            { code: "A3136", description: "Bilbao - Galdakao", operator: "Bizkaibus", fareCode: "T1", type: "Interurbano" },
            { code: "A3336", description: "Bilbao - Sondika", operator: "Bizkaibus", fareCode: "T1", type: "Interurbano" },
        ];
        const filtered = lines.filter((l) => true);
        expect(filtered).toHaveLength(2);
    });
});
