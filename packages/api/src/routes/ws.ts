export const activeTopics = new Map<string, Set<string>>();

export function getTopicsWithSubscribers(): string[] {
    return Array.from(activeTopics.keys());
}
