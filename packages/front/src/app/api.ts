import { API_URL, withLang } from "../lib/api-url";
import { cachePut, cacheGet, isOffline } from "../lib/offline-cache";

export async function api<T>(path: string): Promise<T | null> {
    try {
        const res = await fetch(withLang(`${API_URL}${path}`));
        if (!res.ok) {
            // Offline / error de red: servir desde la caché si existe.
            const cached = await cacheGet<T>(path);
            return cached ?? null;
        }
        const data = await res.json();
        if (data !== undefined && data !== null) await cachePut(path, data);
        return data;
    } catch {
        const cached = await cacheGet<T>(path);
        return cached ?? null;
    }
}

/**
 * Lo mismo que `api()` pero indica si el dato procede de la caché offline
 * (para mostrar una marca de tiempo de "datos guardados").
 */
export async function apiCached<T>(path: string): Promise<{ data: T | null; fromCache: boolean }> {
    if (isOffline()) {
        const cached = await cacheGet<T>(path);
        if (cached != null) return { data: cached, fromCache: true };
    }
    const data = await api<T>(path);
    return { data, fromCache: false };
}
