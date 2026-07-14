import { logger } from "../lib/logger";

type Publisher = (topic: string, data: string) => void;

let publish: Publisher | null = null;

export function setPublisher(fn: Publisher): void {
    publish = fn;
}

export function broadcast(topic: string, data: unknown): void {
    const payload = JSON.stringify(data);
    const dataPreview = typeof data === "object" && data !== null
        ? { type: (data as any).type, code: (data as any).code, items: Array.isArray((data as any).data) ? (data as any).data.length : "?" }
        : {};
    if (publish) {
        logger.info({ topic, byteLen: payload.length, dataPreview }, "broadcast: publishing");
        publish(topic, payload);
    } else {
        logger.warn({ topic }, "broadcast: no publisher available");
    }
}
