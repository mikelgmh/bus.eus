import { describe, it, expect, mock } from "bun:test";

describe("lib/api", () => {
    it("fetches lines list", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(JSON.stringify([{ code: "A3136", description: "Test", operator: "Op", fareCode: "T1", type: "Urban" }])))
        );
        const { api } = await import("../../lib/api");
        const result = await api.lines.list();
        expect(result).toHaveLength(1);
        expect(result[0].code).toBe("A3136");
    });

    it("handles fetch error gracefully", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Network error")));
        const { api } = await import("../../lib/api");
        await expect(api.lines.list()).rejects.toThrow();
    });

    it("fetches stops list", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(JSON.stringify([{ code: "STOP1", name: "Test Stop" }])))
        );
        const { api } = await import("../../lib/api");
        const result = await api.stops.list();
        expect(result).toHaveLength(1);
        expect(result[0].code).toBe("STOP1");
    });

    it("fetches vehicles list", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(JSON.stringify([{ vehicleRef: "BUS1", lineCode: "A3136" }])))
        );
        const { api } = await import("../../lib/api");
        const result = await api.vehicles.list();
        expect(result).toHaveLength(1);
        expect(result[0].vehicleRef).toBe("BUS1");
    });

    it("passes bbox param to stops.list", async () => {
        let calledUrl = "";
        globalThis.fetch = mock((url: string) => {
            calledUrl = url;
            return Promise.resolve(new Response("[]"));
        });
        const { api } = await import("../../lib/api");
        await api.stops.list({ bbox: "43, -3, 44, -2" });
        expect(calledUrl).toContain("bbox=");
    });
});
