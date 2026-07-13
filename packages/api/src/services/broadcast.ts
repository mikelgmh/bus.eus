type Publisher = (topic: string, data: string) => void;

let publish: Publisher | null = null;

export function setPublisher(fn: Publisher): void {
    publish = fn;
}

import { logger } from "../lib/logger";

export function broadcast(topic: string, data: unknown): void {
    if (!publish) {
        logger.warn({ topic }, "broadcast: no publisher set, dropping");
        return;
    }
    const payload = JSON.stringify(data);
    logger.info({ topic, byteLen: payload.length }, "broadcast: publishing");
    publish(topic, payload);
}
