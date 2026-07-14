import { logger } from "../lib/logger";

type Publisher = (topic: string, data: string) => void;

let publish: Publisher | null = null;

export function setPublisher(fn: Publisher): void {
    publish = fn;
}

export function broadcast(topic: string, data: unknown): void {
    const payload = JSON.stringify(data);
    logger.info({ topic, byteLen: payload.length }, "broadcast: publishing");
    if (publish) {
        publish(topic, payload);
    } else {
        logger.warn({ topic }, "broadcast: no publisher available");
    }
}
