export const activeTopics = new Map<string, Set<string>>();
let activeConnectionCount = 0;

export function getTopicsWithSubscribers(): string[] {
    return Array.from(activeTopics.keys());
}

export function getActiveConnectionCount(): number {
    return activeConnectionCount;
}

export function incrementConnections(): void {
    activeConnectionCount++;
}

export function decrementConnections(): void {
    activeConnectionCount = Math.max(0, activeConnectionCount - 1);
}
