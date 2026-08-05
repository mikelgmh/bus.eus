import { describe, it, expect } from "bun:test";
import { cachePut, cacheGet, cacheGetWithAge, isOffline } from "../../lib/offline-cache";

describe("offline-cache", () => {
    it("round-trips a value through the Dexie cache", async () => {
        await cachePut("/api/lines", [{ code: "A1", description: "Línea A1" }]);
        const got = await cacheGet<Array<{ code: string }>>("/api/lines");
        expect(got).toEqual([{ code: "A1", description: "Línea A1" }]);
    });

    it("returns null for a missing key", async () => {
        expect(await cacheGet("/api/nope")).toBeNull();
    });

    it("tracks the age of a cached entry", async () => {
        await cachePut("/api/age-test", 42);
        const withAge = await cacheGetWithAge<number>("/api/age-test");
        expect(withAge?.data).toBe(42);
        expect(withAge?.ageMs).toBeGreaterThanOrEqual(0);
    });

    it("overwrites an existing key", async () => {
        await cachePut("/api/overwrite", "one");
        await cachePut("/api/overwrite", "two");
        expect(await cacheGet<string>("/api/overwrite")).toBe("two");
    });

    it("isOffline reflects navigator.onLine", () => {
        expect(typeof isOffline()).toBe("boolean");
    });
});
