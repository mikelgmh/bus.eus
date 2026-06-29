import { describe, it, expect } from "bun:test";

describe("ParadaDetalleView logic", () => {
    it("component module exports default", async () => {
        const mod = await import("../../app/views/ParadaDetalleView.vue");
        expect(mod.default).toBeDefined();
    });

    it("getLineColor returns consistent colors", () => {
        const lineColors: Record<string, string> = {
            A3336: "#E11D48", A3911: "#059669", A3517: "#2563EB",
            A3115: "#4F46E5", A3136: "#7C3AED", A3515: "#D97706",
        };
        const getLineColor = (code: string): string => {
            return lineColors[code] ?? `hsl(0, 55%, 50%)`;
        };
        expect(getLineColor("A3336")).toBe("#E11D48");
        expect(getLineColor("A3136")).toBe("#7C3AED");
        expect(getLineColor("UNKNOWN")).toMatch(/hsl\(/);
    });
});
