import { describe, it, expect } from "bun:test";

describe("BottomSheet logic", () => {
    it("component exports setup", async () => {
        const mod = await import("../../components/ui/BottomSheet.vue");
        expect(mod.default).toBeDefined();
    });
});
