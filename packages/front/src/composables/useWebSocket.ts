import { API_URL, WS_URL, withLang } from "../lib/api-url";
import { cacheGet, cachePut, isOffline } from "../lib/offline-cache";

type MessageHandler = (data: any) => void;

// Singleton state — shared across every useWebSocket() call
let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let connected = false;
let intentionalClose = false;
const subscribedTopics = new Set<string>();
const handlers = new Map<string, Set<MessageHandler>>();
const fallbackTimers = new Map<string, ReturnType<typeof setTimeout>>();
let instanceCount = 0;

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
    const cacheLookupKey = `stops-times:${stopCode}`;

    const wrappedOnData = (data: any) => {
        clearTimeout(fallbackTimers.get(cacheKey));
        fallbackTimers.delete(cacheKey);
        if (data !== undefined && data !== null) cachePut(cacheLookupKey, data);
        onData(data);
    };

    // Sin conexión: servir inmediatamente los tiempos guardados.
    if (isOffline()) {
        cacheGet(cacheLookupKey).then((cached) => {
            if (cached != null) onData(cached);
        });
    }

    const unsub = subscribe(topic, (msg) => {
        if (msg.code === stopCode || msg.code === String(parseInt(stopCode, 10))) {
            wrappedOnData(msg.data);
        }
    });

    // Track active stop so the fallback can be cleared on unsubscribe
    const timer = setTimeout(async () => {
        try {
            const qs = company ? `?company=${company}` : "";
            const res = await fetch(withLang(`${API_URL}/api/stops-times/${stopCode}${qs}`));
            const data = await res.json();
            wrappedOnData(data);
        } catch {}
    }, timeoutMs);
    fallbackTimers.set(cacheKey, timer);

    return () => {
        unsub();
        clearTimeout(fallbackTimers.get(cacheKey));
        fallbackTimers.delete(cacheKey);
    };
}

// When the tab comes back to foreground, force a reconnect so the server
// re-pushes cached stop times for all subscribed topics.
if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            intentionalClose = false;
            if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
                socket.close();
                reconnectTimer = setTimeout(connect, 3000);
            } else if (!socket || socket.readyState === WebSocket.CLOSED) {
                connect();
            }
        }
    });
}

export function useWebSocket() {
    instanceCount++;

    return {
        connect,
        disconnect,
        subscribe,
        fetchTimesWithFallback,
    };
}