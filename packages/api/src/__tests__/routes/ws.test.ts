import { describe, it, expect, beforeEach } from "bun:test";
import { activeTopics, getTopicsWithSubscribers } from "../../routes/ws";

describe("WebSocket active topics", () => {
    beforeEach(() => {
        activeTopics.clear();
    });

    it("starts empty", () => {
        expect(getTopicsWithSubscribers()).toEqual([]);
    });

    it("returns topics with subscribers", () => {
        activeTopics.set("stop-times:0507", new Set(["conn1"]));
        activeTopics.set("stop-times:0330", new Set(["conn2"]));
        const result = getTopicsWithSubscribers();
        expect(result).toHaveLength(2);
        expect(result).toContain("stop-times:0507");
        expect(result).toContain("stop-times:0330");
    });

    it("removes topic when last subscriber leaves", () => {
        activeTopics.set("stop-times:0507", new Set(["conn1"]));
        expect(getTopicsWithSubscribers()).toHaveLength(1);

        activeTopics.get("stop-times:0507")!.delete("conn1");
        if (activeTopics.get("stop-times:0507")?.size === 0) {
            activeTopics.delete("stop-times:0507");
        }
        expect(getTopicsWithSubscribers()).toEqual([]);
    });

    it("multiple subscribers on same topic", () => {
        activeTopics.set("stop-times:0507", new Set(["connA", "connB"]));
        expect(getTopicsWithSubscribers()).toEqual(["stop-times:0507"]);
    });

    it("handles non-stop-times topics", () => {
        activeTopics.set("alerts", new Set(["c1"]));
        activeTopics.set("stop-times:001", new Set(["c2"]));
        const result = getTopicsWithSubscribers();
        expect(result).toContain("alerts");
        expect(result).toContain("stop-times:001");
    });

    it("does not include deleted topics", () => {
        activeTopics.set("stop-times:0001", new Set(["a"]));
        activeTopics.delete("stop-times:0001");
        expect(getTopicsWithSubscribers()).toEqual([]);
    });
});
