import { logger } from "../lib/logger";

type Publisher = (topic: string, data: string) => void;

let serverPublish: Publisher | null = null;
const wsPublishers: Set<Publisher> = new Set();
let broadcastId = 0;

export function setPublisher(fn: Publisher): void {
    serverPublish = fn;
}

export function addWsPublisher(fn: Publisher): () => void {
    wsPublishers.add(fn);
    return () => wsPublishers.delete(fn);
}

export function broadcast(topic: string, data: unknown): void {
    const payload = JSON.stringify(data);
    const id = ++broadcastId;

    // Try server-level publish (Bun Server.publish) — works for all connections
    if (serverPublish) {
        serverPublish(topic, payload);
    }

    // Fallback: try each active WS connection's publish
    if (wsPublishers.size > 0) {
        for (const fn of wsPublishers) {
            try { fn(topic, payload); } catch {}
        }
    }

    if (!serverPublish && wsPublishers.size === 0) {
        logger.warn({ topic, broadcastId: id }, "broadcast: no publisher available");
    }
}
