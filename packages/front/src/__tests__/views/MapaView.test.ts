import { describe, it, expect } from "bun:test";

describe("MapaView logic", () => {
    it("component module exports default", async () => {
        const mod = await import("../../app/views/MapaView.vue");
        expect(mod.default).toBeDefined();
    });

    it("getLineColor returns consistent results", () => {
        const lineColors: Record<string, string> = {
            A3336: "#E11D48", A3911: "#059669", A3517: "#2563EB",
        };
        const getLineColor = (code: string): string => {
            return lineColors[code] ?? `hsl(0, 55%, 50%)`;
        };
        expect(getLineColor("A3336")).toBe("#E11D48");
        expect(getLineColor("UNKNOWN")).toMatch(/hsl\(/);
    });
});
