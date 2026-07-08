type Publisher = (topic: string, data: string) => void;

let publish: Publisher | null = null;

export function setPublisher(fn: Publisher): void {
    publish = fn;
}

export function broadcast(topic: string, data: unknown): void {
    publish?.(topic, JSON.stringify(data));
}
