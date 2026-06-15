interface CacheEntry<T> {
    data: T;
    expiry: number;
}

export class SimpleCache {
    private store = new Map<string, CacheEntry<unknown>>();
    private defaultTtl: number;

    constructor(defaultTtlMs = 30_000) {
        this.defaultTtl = defaultTtlMs;
    }

    get<T>(key: string): T | null {
        const entry = this.store.get(key);
        if (!entry) return null;
        if (Date.now() > entry.expiry) {
            this.store.delete(key);
            return null;
        }
        return entry.data as T;
    }

    set<T>(key: string, data: T, ttlMs?: number): void {
        this.store.set(key, {
            data,
            expiry: Date.now() + (ttlMs ?? this.defaultTtl),
        });
    }

    has(key: string): boolean {
        return this.get(key) !== null;
    }

    clear(): void {
        this.store.clear();
    }
}

export const cache = new SimpleCache();
