import { AsyncLocalStorage } from "node:async_hooks";

// Singleton global para asegurar una única instancia del storage entre
// Astro/Middleware y Vite/Vue (SSR).
const GLOBAL_LOCALE_STORAGE_KEY = Symbol.for("bus.eus.locale.storage");
const _global = globalThis as any;

if (!_global[GLOBAL_LOCALE_STORAGE_KEY]) {
    _global[GLOBAL_LOCALE_STORAGE_KEY] = new AsyncLocalStorage<string>();
}

export const localeStorage = _global[GLOBAL_LOCALE_STORAGE_KEY] as AsyncLocalStorage<string>;

/**
 * Helper para obtener el locale actual en cualquier parte del código (SSR).
 */
export function getSSRLocale(): string | undefined {
    return localeStorage.getStore();
}
