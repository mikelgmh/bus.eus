import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { setPublisher, broadcast } from "../../services/broadcast";

describe("broadcast", () => {
    let published: Array<{ topic: string; data: string }>;

    beforeEach(() => {
        published = [];
        setPublisher((topic, data) => { published.push({ topic, data }); });
    });

    afterEach(() => {
        setPublisher(null as any);
    });

    it("broadcasts to the set publisher", () => {
        broadcast("test-topic", { hello: "world" });
        expect(published).toHaveLength(1);
        expect(published[0].topic).toBe("test-topic");
        expect(published[0].data).toBe(JSON.stringify({ hello: "world" }));
    });

    it("handles multiple broadcasts in order", () => {
        broadcast("a", 1);
        broadcast("b", 2);
        expect(published).toHaveLength(2);
        expect(published[0].topic).toBe("a");
        expect(published[1].topic).toBe("b");
    });

    it("serializes data as JSON string", () => {
        const arr = [1, "two", { three: 3 }];
        broadcast("arr", arr);
        expect(published[0].data).toBe(JSON.stringify(arr));
    });

    it("does not throw when publisher is null", () => {
        setPublisher(null as any);
        expect(() => broadcast("any", "data")).not.toThrow();
    });

    it("does not throw when broadcast is called before setPublisher", () => {
        setPublisher(null as any);
        expect(() => broadcast("topic", "msg")).not.toThrow();
    });

    it("setPublisher replaces previous publisher", () => {
        const calls: string[] = [];
        setPublisher((t) => calls.push("first:" + t));
        broadcast("x", 1);
        setPublisher((t) => calls.push("second:" + t));
        broadcast("y", 2);
        expect(calls).toEqual(["first:x", "second:y"]);
    });
});
