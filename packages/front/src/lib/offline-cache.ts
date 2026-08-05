import Dexie, { type Table } from "dexie";

interface CacheEntry {
    key: string;
    data: unknown;
    storedAt: number;
}

class OfflineDB extends Dexie {
    cache!: Table<CacheEntry, string>;

    constructor() {
        super("busapp-offline");
        this.version(1).stores({
            cache: "key",
        });
    }
}

// Dexie captura `indexedDB` a nivel de módulo. Para que el orden de carga no
// rompa los tests (fake-indexeddb) ni el runtime, refrescamos las dependencias
// justo antes de usar la base de datos.
function refreshDeps(): void {
    const g = globalThis as any;
    Dexie.dependencies = {
        indexedDB: g.indexedDB || g.mozIndexedDB || g.webkitIndexedDB || g.msIndexedDB,
        IDBKeyRange: g.IDBKeyRange || g.webkitIDBKeyRange,
    };
}

let db: OfflineDB | null = null;

function getDb(): OfflineDB | null {
    refreshDeps();
    if (!Dexie.dependencies.indexedDB) return null;
    if (!db) db = new OfflineDB();
    return db;
}

/**
 * Caché read/write-through para respuestas de la API. Permite servir datos
 * previamente descargados cuando el dispositivo está sin conexión.
 */
export async function cachePut(key: string, data: unknown): Promise<void> {
    try {
        const d = getDb();
        if (!d) return;
        await d.cache.put({ key, data, storedAt: Date.now() });
    } catch {
        // IndexedDB no disponible — ignorar
    }
}

export async function cacheGet<T>(key: string): Promise<T | null> {
    try {
        const d = getDb();
        if (!d) return null;
        const entry = await d.cache.get(key);
        return entry ? (entry.data as T) : null;
    } catch {
        return null;
    }
}

export async function cacheGetWithAge<T>(key: string): Promise<{ data: T; ageMs: number } | null> {
    try {
        const d = getDb();
        if (!d) return null;
        const entry = await d.cache.get(key);
        if (!entry) return null;
        return { data: entry.data as T, ageMs: Date.now() - entry.storedAt };
    } catch {
        return null;
    }
}

export async function cacheDelete(key: string): Promise<void> {
    try {
        const d = getDb();
        if (!d) return;
        await d.cache.delete(key);
    } catch {
        // ignore
    }
}

/** True si el dispositivo no tiene conexión de red. */
export function isOffline(): boolean {
    return typeof navigator !== "undefined" && navigator.onLine === false;
}
