import { API_URL, WS_URL } from "../lib/api-url";

type MessageHandler = (data: any) => void;

export function useWebSocket() {
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let connected = false;
    let intentionalClose = false;
    const subscribedTopics = new Set<string>();
    const handlers = new Map<string, Set<MessageHandler>>();
    const fallbackTimers = new Map<string, ReturnType<typeof setTimeout>>();

    function connect() {
        if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
        intentionalClose = false;
        socket = new WebSocket(WS_URL);

        socket.onopen = () => {
            connected = true;
            for (const topic of subscribedTopics) {
                socket!.send(JSON.stringify({ type: "subscribe", topic }));
            }
        };

        socket.onmessage = (event) => {
            let msg: any;
            try { msg = JSON.parse(event.data); } catch { return; }
            if (msg.type === "stop-times") {
                const h = handlers.get("stop-times");
                if (h) for (const fn of h) fn(msg);
            }
        };

        socket.onclose = () => {
            connected = false;
            socket = null;
            if (!intentionalClose) {
                reconnectTimer = setTimeout(connect, 3000);
            }
        };

        socket.onerror = () => {
            socket?.close();
        };
    }

    function disconnect() {
        intentionalClose = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        if (socket) { socket.close(); socket = null; }
        connected = false;
    }

    function subscribe(topic: string, onData: MessageHandler): () => void {
        subscribedTopics.add(topic);
        if (!handlers.has("stop-times")) handlers.set("stop-times", new Set());
        handlers.get("stop-times")!.add(onData);

        if (socket?.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "subscribe", topic }));
        } else if (!socket || socket.readyState === WebSocket.CLOSED) {
            connect();
        }

        return () => {
            handlers.get("stop-times")?.delete(onData);
            subscribedTopics.delete(topic);
            if (socket?.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: "unsubscribe", topic }));
            }
        };
    }

    function fetchTimesWithFallback(stopCode: string, onData: (data: any) => void, timeoutMs = 5000, company?: string): () => void {
        const topic = company ? `stop-times:${company}:${stopCode}` : `stop-times:${stopCode}`;
        const cacheKey = company ? `${company}:${stopCode}` : stopCode;
        const unsub = subscribe(topic, (msg) => {
            if (msg.code === stopCode || msg.code === String(parseInt(stopCode, 10))) {
                clearTimeout(fallbackTimers.get(cacheKey));
                fallbackTimers.delete(cacheKey);
                onData(msg.data);
            }
        });

        const timer = setTimeout(async () => {
            try {
                const qs = company ? `?company=${company}` : "";
                const res = await fetch(`${API_URL}/api/stops-times/${stopCode}${qs}`);
                const data = await res.json();
                onData(data);
            } catch {}
        }, timeoutMs);
        fallbackTimers.set(cacheKey, timer);

        return () => {
            unsub();
            clearTimeout(fallbackTimers.get(cacheKey));
            fallbackTimers.delete(cacheKey);
        };
    }

    return { connect, disconnect, subscribe, fetchTimesWithFallback };
}
