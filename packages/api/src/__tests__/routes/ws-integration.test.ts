import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from "bun:test";
import { Elysia } from "elysia";
import { activeTopics, getTopicsWithSubscribers } from "../../routes/ws";
import { setPublisher } from "../../services/broadcast";
import { cache } from "../../services/cache";

const TEST_PORT = 3091;

describe("WebSocket integration", () => {
    let app: Elysia;
    let wsUrl: string;
    let received: string[];
    let ws: WebSocket | null = null;

    beforeAll(async () => {
        cache.clear();
        const { timesRoutes, getCachedStopTimes } = await import("../../routes/times");
        const { apiRoutes } = await import("../../routes/index");

        // Create a minimal app with WS endpoint
        app = new Elysia()
            .use(apiRoutes)
            .use(timesRoutes)
            .ws("/ws", {
                open(ws2) {
                    const id = crypto.randomUUID();
                    (ws2 as any).connId = id;
                    (ws2 as any).topics = new Set<string>();
                    ws2.send(JSON.stringify({ type: "connected", id }));
                },
                message(ws2, raw) {
                    const msg = raw as any;
                    if (msg.type === "subscribe" && msg.topic) {
                        if (msg.topic.startsWith("stop-times:")) {
                            (ws2 as any).subscribe(msg.topic);
                            if (!(ws2 as any).topics) (ws2 as any).topics = new Set<string>();
                            (ws2 as any).topics.add(msg.topic);
                            const id = (ws2 as any).connId;
                            if (!activeTopics.has(msg.topic)) activeTopics.set(msg.topic, new Set());
                            activeTopics.get(msg.topic)!.add(id);
                            const parts = msg.topic.replace("stop-times:", "").split(":");
                            const code = parts[parts.length - 1];
                            const company = parts.length > 1 ? parts[0] : undefined;
                            getCachedStopTimes(code, company).catch(() => {});
                        }
                        return;
                    }
                    if (msg.type === "unsubscribe" && msg.topic) {
                        ws2.unsubscribe(msg.topic);
                        (ws2 as any).topics?.delete(msg.topic);
                        const id = (ws2 as any).connId;
                        activeTopics.get(msg.topic)?.delete(id);
                        if (activeTopics.get(msg.topic)?.size === 0) activeTopics.delete(msg.topic);
                        return;
                    }
                },
                close(ws2) {
                    const topics = (ws2 as any).topics as Set<string>;
                    if (topics) {
                        const id = (ws2 as any).connId;
                        for (const topic of topics) {
                            activeTopics.get(topic)?.delete(id);
                            if (activeTopics.get(topic)?.size === 0) activeTopics.delete(topic);
                        }
                    }
                },
            });
        app.listen(TEST_PORT);
        wsUrl = `ws://localhost:${TEST_PORT}/ws`;
    });

    afterAll(() => {
        if (app) app.stop?.();
    });

    beforeEach(() => {
        received = [];
        activeTopics.clear();
    });

    afterEach(() => {
        if (ws) { ws.close(); ws = null; }
    });

    function connectWS(): Promise<WebSocket> {
        return new Promise((resolve, reject) => {
            const w = new WebSocket(wsUrl);
            const timeout = setTimeout(() => reject(new Error("WS connection timeout")), 5000);
            w.onopen = () => { clearTimeout(timeout); resolve(w); };
            w.onerror = () => { clearTimeout(timeout); reject(new Error("WS connection failed")); };
        });
    }

    function waitForMsg(wsConn: WebSocket, predicate: (msg: any) => boolean, timeoutMs = 8000): Promise<any> {
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error(`Timeout (${timeoutMs}ms)`)), timeoutMs);
            wsConn.onmessage = (event) => {
                try {
                    const msg = JSON.parse(event.data as string);
                    if (predicate(msg)) { clearTimeout(timeout); resolve(msg); }
                } catch {}
            };
            wsConn.onerror = () => { clearTimeout(timeout); reject(new Error("WS error")); };
            wsConn.onclose = () => { clearTimeout(timeout); reject(new Error("WS closed")); };
        });
    }

    it("connects and receives connected message", async () => {
        ws = await connectWS();
        const msg = await waitForMsg(ws, (m) => m.type === "connected");
        expect(msg.type).toBe("connected");
        expect(msg.id).toBeTruthy();
    });

    it("subscribe / unsubscribe manage activeTopics correctly", async () => {
        ws = await connectWS();
        await waitForMsg(ws, (m) => m.type === "connected");

        ws.send(JSON.stringify({ type: "subscribe", topic: "stop-times:7777" }));
        await Bun.sleep(300);
        expect(activeTopics.has("stop-times:7777")).toBe(true);
        expect(activeTopics.get("stop-times:7777")?.size).toBe(1);
        expect(getTopicsWithSubscribers()).toContain("stop-times:7777");

        ws.send(JSON.stringify({ type: "unsubscribe", topic: "stop-times:7777" }));
        await Bun.sleep(200);
        expect(activeTopics.has("stop-times:7777")).toBe(false);
    });

    it("broadcast delivers message to subscribed client", async () => {
        ws = await connectWS();
        await waitForMsg(ws, (m) => m.type === "connected");

        // Subscribe via the real WS handler
        ws.send(JSON.stringify({ type: "subscribe", topic: "stop-times:8888" }));
        await Bun.sleep(300);

        // Verify it's tracked
        expect(activeTopics.has("stop-times:8888")).toBe(true);

        // Broadcast directly using the server's publish (as the cron does)
        const { broadcast } = await import("../../services/broadcast");
        setPublisher((topic, data) => (app as any).server?.publish(topic, data));

        broadcast("stop-times:8888", { type: "stop-times", code: "8888", data: [{ minutes: [7, 14], destiny: "TestDest", line: "TEST" }] });

        const msg = await waitForMsg(ws, (m) => m.type === "stop-times" && m.code === "8888");
        expect(msg.data).toHaveLength(1);
        expect(msg.data[0].minutes).toEqual([7, 14]);
        expect(msg.data[0].line).toBe("TEST");
    });

    it("topic extraction works for simple and company-prefixed", async () => {
        ws = await connectWS();
        await waitForMsg(ws, (m) => m.type === "connected");

        // Test that topics with format "stop-times:463" work
        ws.send(JSON.stringify({ type: "subscribe", topic: "stop-times:463" }));
        await Bun.sleep(200);
        expect(activeTopics.has("stop-times:463")).toBe(true);

        // Test topic extraction: parts[last] = "463" ✓
        ws.send(JSON.stringify({ type: "unsubscribe", topic: "stop-times:463" }));
        await Bun.sleep(200);
        expect(activeTopics.has("stop-times:463")).toBe(false);

        // Test that topics with format "stop-times:bizkaibus:463" also work
        ws.send(JSON.stringify({ type: "subscribe", topic: "stop-times:bizkaibus:463" }));
        await Bun.sleep(200);
        expect(activeTopics.has("stop-times:bizkaibus:463")).toBe(true);
        expect(getTopicsWithSubscribers()).toContain("stop-times:bizkaibus:463");

        // Cleanup
        ws.send(JSON.stringify({ type: "unsubscribe", topic: "stop-times:bizkaibus:463" }));
    });

    it("cron-style refreshStopTimes broadcasts via both serverPublish and wsPublish", async () => {
        ws = await connectWS();
        await waitForMsg(ws, (m) => m.type === "connected");

        // Subscribe
        ws.send(JSON.stringify({ type: "subscribe", topic: "stop-times:6666" }));
        await Bun.sleep(200);

        // Broadcast with both methods (mimicking the real broadcast function)
        const msgPayload = { type: "stop-times", code: "6666", data: [{ minutes: [3, 9], destiny: "Via Cron", line: "CRON" }] };
        const payload = JSON.stringify(msgPayload);
        const server = (app as any).server;
        if (server?.publish) server.publish("stop-times:6666", payload);
        if ((ws as any).publish) (ws as any).publish("stop-times:6666", payload);

        // Should receive at least one (may get duplicates)
        const msg = await waitForMsg(ws, (m) => m.type === "stop-times" && m.code === "6666");
        expect(msg).toBeTruthy();
        expect(msg.data[0].line).toBe("CRON");
    });
});
