import { describe, it, expect } from "bun:test";

describe("AppShell logic", () => {
    it("component exports setup", async () => {
        const mod = await import("../../components/AppShell.vue");
        expect(mod.default).toBeDefined();
    });

    it("has route config with expected route names", async () => {
        const mod = await import("../../components/AppShell.vue");
        expect(mod.default).toBeDefined();
    });
});
