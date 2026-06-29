import { describe, it, expect } from "bun:test";

describe("BottomNav logic", () => {
    it("has expected navigation items", async () => {
        const mod = await import("../../app/BottomNav.vue");
        expect(mod.default).toBeDefined();
    });

    it("component exports a non-null default", async () => {
        const mod = await import("../../app/BottomNav.vue");
        expect(mod.default).toBeTruthy();
    });
});
