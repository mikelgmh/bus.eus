import { describe, it, expect, beforeEach } from "bun:test";
import { SimpleCache, cache } from "../../services/cache";

describe("SimpleCache", () => {
    let c: SimpleCache;

    beforeEach(() => {
        c = new SimpleCache(1000);
    });

    it("stores and retrieves values", () => {
        c.set("key", { foo: "bar" });
        expect(c.get("key")).toEqual({ foo: "bar" });
    });

    it("returns null for missing keys", () => {
        expect(c.get("nonexistent")).toBeNull();
    });

    it("respects custom TTL", () => {
        c.set("short", "data", 10);
        expect(c.get("short")).toBe("data");
    });

    it("expires entries after TTL", async () => {
        const fast = new SimpleCache(5);
        fast.set("gone", "soon");
        await Bun.sleep(10);
        expect(fast.get("gone")).toBeNull();
    });

    it("has returns true for valid entries", () => {
        c.set("present", 42);
        expect(c.has("present")).toBe(true);
    });

    it("has returns false for expired or missing entries", () => {
        expect(c.has("missing")).toBe(false);
    });

    it("clear removes all entries", () => {
        c.set("a", 1);
        c.set("b", 2);
        c.clear();
        expect(c.get("a")).toBeNull();
        expect(c.get("b")).toBeNull();
    });

    it("uses default TTL when not specified", () => {
        const c2 = new SimpleCache(5000);
        c2.set("key", "val");
        expect(c2.get("key")).toBe("val");
    });

    it("imported singleton cache is an instance", () => {
        expect(cache).toBeInstanceOf(SimpleCache);
    });
});
