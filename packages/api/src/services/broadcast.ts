import { logger } from "../lib/logger";

type Publisher = (topic: string, data: string) => void;

let publish: Publisher | null = null;
let wsPublish: ((topic: string, data: string) => void) | null = null;

export function setPublisher(fn: Publisher): void {
    publish = fn;
}

/** Store an active WS publish function as fallback (Bun server.publish may not work) */
export function setWsPublisher(fn: (topic: string, data: string) => void): void {
    wsPublish = fn;
}

export function broadcast(topic: string, data: unknown): void {
    const payload = JSON.stringify(data);
    logger.info({ topic, byteLen: payload.length }, "broadcast: publishing");
    // Try Elysia ws.publish first (more reliable), fall back to Bun server.publish
    if (wsPublish) {
        wsPublish(topic, payload);
        return;
    }
    if (publish) {
        publish(topic, payload);
        return;
    }
    logger.warn({ topic }, "broadcast: no publisher available");
}
