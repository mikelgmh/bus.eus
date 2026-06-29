import { describe, it, expect, beforeEach } from "bun:test";

// Polyfill IndexedDB for Dexie
import "fake-indexeddb/auto";

describe("favorites", () => {
    beforeEach(async () => {
        const { getAllFavoriteStops, removeFavoriteStop } = await import("../../app/favorites");
        const all = await getAllFavoriteStops();
        for (const s of all) {
            await removeFavoriteStop(s.code);
        }
    });

    it("toggleFavoriteStop adds a stop", async () => {
        const { toggleFavoriteStop, getAllFavoriteStops } = await import("../../app/favorites");
        const added = await toggleFavoriteStop({ code: "STOP1", name: "Test Stop", lines: ["A3136"] });
        expect(added).toBe(true);
        const all = await getAllFavoriteStops();
        expect(all).toHaveLength(1);
        expect(all[0].code).toBe("STOP1");
    });

    it("toggleFavoriteStop removes an existing stop", async () => {
        const { toggleFavoriteStop, getAllFavoriteStops } = await import("../../app/favorites");
        await toggleFavoriteStop({ code: "STOP2", name: "Stop 2", lines: [] });
        const removed = await toggleFavoriteStop({ code: "STOP2", name: "Stop 2", lines: [] });
        expect(removed).toBe(false);
        const all = await getAllFavoriteStops();
        expect(all).toHaveLength(0);
    });

    it("isFavoriteStop returns true after adding", async () => {
        const { toggleFavoriteStop, isFavoriteStop } = await import("../../app/favorites");
        await toggleFavoriteStop({ code: "STOP3", name: "Stop 3", lines: ["A3336"] });
        const fav = await isFavoriteStop("STOP3");
        expect(fav).toBe(true);
    });

    it("isFavoriteStop returns false for non-favorite", async () => {
        const { isFavoriteStop } = await import("../../app/favorites");
        const fav = await isFavoriteStop("NONEXISTENT");
        expect(fav).toBe(false);
    });

    it("removeFavoriteStop removes a stop", async () => {
        const { toggleFavoriteStop, removeFavoriteStop, getAllFavoriteStops } = await import("../../app/favorites");
        await toggleFavoriteStop({ code: "STOP4", name: "Stop 4", lines: [] });
        await removeFavoriteStop("STOP4");
        const all = await getAllFavoriteStops();
        expect(all).toHaveLength(0);
    });

    it("getAllFavoriteStops returns empty array when empty", async () => {
        const { getAllFavoriteStops } = await import("../../app/favorites");
        const all = await getAllFavoriteStops();
        expect(Array.isArray(all)).toBe(true);
        expect(all).toHaveLength(0);
    });

    it("stores stop with lines metadata", async () => {
        const { toggleFavoriteStop, getAllFavoriteStops } = await import("../../app/favorites");
        await toggleFavoriteStop({ code: "STOP5", name: "Multi-line Stop", lines: ["A3136", "A3336", "A3911"] });
        const all = await getAllFavoriteStops();
        expect(all[0].lines).toEqual(["A3136", "A3336", "A3911"]);
    });
});
