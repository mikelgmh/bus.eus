import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

describe("useWebSocket", () => {
    let originalWebSocket: typeof WebSocket;
    let originalFetch: typeof fetch;
    let wsInstances: Array<any>;
    let lastWs: { disconnect: () => void } | null = null;

    class FakeWebSocket {
        static OPEN = 1;
        static CLOSED = 3;
        readyState = FakeWebSocket.OPEN;
        onopen: (() => void) | null = null;
        onmessage: ((e: MessageEvent) => void) | null = null;
        onclose: (() => void) | null = null;
        onerror: (() => void) | null = null;
        sent: string[] = [];
        url: string;
        constructor(url: string) {
            this.url = url;
            this.sent = [];
            wsInstances.push(this);
        }
        send(data: string) { this.sent.push(data); }
        close() { this.readyState = FakeWebSocket.CLOSED; this.onclose?.(); }
    }

    beforeEach(() => {
        originalWebSocket = globalThis.WebSocket;
        originalFetch = globalThis.fetch;
        wsInstances = [];
        globalThis.WebSocket = FakeWebSocket as any;
    });

    afterEach(() => {
        globalThis.WebSocket = originalWebSocket;
        globalThis.fetch = originalFetch;
        // The module keeps a singleton socket that survives between tests
        // (module caching), so close it to force a fresh connection next time.
        lastWs?.disconnect();
        lastWs = null;
    });

    async function freshModule() {
        const { useWebSocket } = await import("../../composables/useWebSocket");
        const ws = useWebSocket();
        lastWs = ws;
        return ws;
    }

    async function openAndFlush(): Promise<void> {
        for (const w of wsInstances) {
            w.onopen?.();
        }
        await Bun.sleep(0);
    }

    it("connects to the correct WS URL", async () => {
        const ws = await freshModule();
        ws.connect();
        expect(wsInstances).toHaveLength(1);
        expect(wsInstances[0].url).toMatch(/ws:\/\/localhost:3000\/ws$/);
    });

    it("subscribe sends subscribe message via onopen", async () => {
        const ws = await freshModule();
        const unsub = ws.subscribe("stop-times:0507", () => {});
        await openAndFlush();
        expect(wsInstances[0].sent).toContain(JSON.stringify({ type: "subscribe", topic: "stop-times:0507" }));
        expect(typeof unsub).toBe("function");
    });

    it("unsubscribe stops receiving messages", async () => {
        const ws = await freshModule();
        const received: any[] = [];
        const unsub = ws.subscribe("stop-times:0507", (data) => received.push(data));
        await openAndFlush();
        unsub();
        const msgEvent = { data: JSON.stringify({ type: "stop-times", code: "0507", data: [] }) } as MessageEvent;
        wsInstances[0].onmessage?.(msgEvent);
        expect(received).toHaveLength(0);
    });

    it("fetchTimesWithFallback calls HTTP fetch after timeout", async () => {
        let fetchCalled = false;
        globalThis.fetch = mock(() => {
            fetchCalled = true;
            return Promise.resolve(new Response(JSON.stringify([{ minutes: [5, 10], destiny: "Dest", line: "L1" }])));
        });

        const ws = await freshModule();
        const received: any[] = [];
        ws.fetchTimesWithFallback("0507", (data) => received.push(data), 50);
        await Bun.sleep(150);
        expect(fetchCalled).toBe(true);
        expect(received.length).toBeGreaterThan(0);
    });

    it("fetchTimesWithFallback prefers WS data over HTTP fallback", async () => {
        let fetchCalled = false;
        globalThis.fetch = mock(() => {
            fetchCalled = true;
            return Promise.resolve(new Response(JSON.stringify([{ minutes: [99], destiny: "Fallback", line: "F" }])));
        });

        const ws = await freshModule();
        const received: any[] = [];
        ws.fetchTimesWithFallback("0507", (data) => received.push(data), 200);
        await openAndFlush();
        await Bun.sleep(50);
        const msgEvent = {
            data: JSON.stringify({ type: "stop-times", code: "0507", data: [{ minutes: [3], destiny: "WS", line: "A1" }] }),
        } as MessageEvent;
        wsInstances[0].onmessage?.(msgEvent);
        await Bun.sleep(50);
        expect(received).toHaveLength(1);
        expect(received[0][0].minutes[0]).toBe(3);
        expect(fetchCalled).toBe(false);
    });

    it("disconnect cleans up and stops reconnect", async () => {
        const ws = await freshModule();
        ws.connect();
        ws.disconnect();
        expect(wsInstances[0].readyState).toBe(FakeWebSocket.CLOSED);
    });

    it("resubscribes on reconnect", async () => {
        const ws = await freshModule();
        ws.subscribe("stop-times:0507", () => {});

        // Simulate disconnect + reconnect
        const firstWs = wsInstances[0];
        firstWs.readyState = FakeWebSocket.CLOSED;
        firstWs.onclose?.(); // sets socket = null internally

        ws.connect(); // creates new socket (bypasses 3s timer)
        const secondWs = wsInstances[wsInstances.length - 1];
        secondWs.onopen?.(); // triggers re-subscribe

        expect(secondWs.sent).toContain(JSON.stringify({ type: "subscribe", topic: "stop-times:0507" }));
    });
});
