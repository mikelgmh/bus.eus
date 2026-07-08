const WS_URL = (import.meta.env.PUBLIC_API_URL || "http://localhost:3000").replace(/^http/, "ws") + "/ws";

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

    function fetchTimesWithFallback(stopCode: string, onData: (data: any) => void, timeoutMs = 5000): () => void {
        const unsub = subscribe(`stop-times:${stopCode}`, (msg) => {
            if (msg.code === stopCode || msg.code === String(parseInt(stopCode, 10))) {
                clearTimeout(fallbackTimers.get(stopCode));
                fallbackTimers.delete(stopCode);
                onData(msg.data);
            }
        });

        const timer = setTimeout(async () => {
            try {
                const res = await fetch(`/api/stops-times/${stopCode}`);
                const data = await res.json();
                onData(data);
            } catch {}
        }, timeoutMs);
        fallbackTimers.set(stopCode, timer);

        return () => {
            unsub();
            clearTimeout(fallbackTimers.get(stopCode));
            fallbackTimers.delete(stopCode);
        };
    }

    return { connect, disconnect, subscribe, fetchTimesWithFallback };
}
