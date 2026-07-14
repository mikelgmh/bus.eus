import { Elysia } from "elysia";
import { getProvider, getAllProviders } from "../providers/registry";
import { cache } from "../services/cache";
import { broadcast } from "../services/broadcast";

const pendingRequests = new Map<string, Promise<unknown[]>>();
const pendingProviders = new Map<string, Set<string>>(); // code → Set<providerId>
const PROVIDER_TIMEOUT = 65_000;

async function fetchWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
    return Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), timeoutMs)
        ),
    ]);
}

async function firstSuccessfulResult(code: string): Promise<unknown[]> {
    const providers = getAllProviders();
    let pendingForCode = pendingProviders.get(code);
    if (!pendingForCode) {
        pendingForCode = new Set();
        pendingProviders.set(code, pendingForCode);
    }

    return new Promise((resolve) => {
        let settled = 0;
        let resolved = false;
        let total = 0;

        for (const p of providers) {
            if (pendingForCode!.has(p.id)) continue;
            total++;
            pendingForCode!.add(p.id);
            fetchWithTimeout(() => p.fetchStopTimes(code), PROVIDER_TIMEOUT)
                .then((result) => {
                    if (!resolved && result.length > 0) {
                        resolved = true;
                        resolve(result);
                    }
                })
                .catch(() => {})
                .finally(() => {
                    pendingForCode!.delete(p.id);
                    if (pendingForCode!.size === 0) pendingProviders.delete(code);
                    settled++;
                    if (settled === total && !resolved) {
                        resolve([]);
                    }
                });
        }

        if (total === 0) resolve([]);
    });
}

export async function getCachedStopTimes(code: string, company?: string): Promise<unknown[]> {
    const cacheKey = company ? `stops-times:${company}:${code}` : `stops-times:${code}`;
    const cached = cache.get<unknown[]>(cacheKey);
    if (cached) return cached;

    const pendingKey = company ? `${company}:${code}` : code;
    const pending = pendingRequests.get(pendingKey);
    if (pending) return pending;

    const wsTopic = company ? `stop-times:${company}:${code}` : `stop-times:${code}`;
    const promise = (async () => {
        if (company) {
            const provider = getProvider(company);
            if (!provider) return [];
            const result = await fetchWithTimeout(() => provider.fetchStopTimes(code), PROVIDER_TIMEOUT);
            cache.set(cacheKey, result);
            broadcast(wsTopic, { type: "stop-times", code, data: result, company });
            return result;
        }

        const result = await firstSuccessfulResult(code);
        if (result.length > 0) {
            cache.set(cacheKey, result);
            broadcast(wsTopic, { type: "stop-times", code, data: result });
            return result;
        }
        return [];
    })();

    pendingRequests.set(pendingKey, promise);
    try {
        const result = await promise;
        return result;
    } finally {
        pendingRequests.delete(pendingKey);
    }
}

/**
 * Forces a refresh of stop times from providers, bypasses cache, always broadcasts.
 * Used by the cron job to push real-time updates to WebSocket subscribers.
 */
export async function refreshStopTimes(code: string): Promise<void> {
    const result = await firstSuccessfulResult(code);
    const wsTopic = `stop-times:${code}`;
    if (result.length > 0) {
        cache.set(`stops-times:${code}`, result);
        broadcast(wsTopic, { type: "stop-times", code, data: result });
    } else {
        // Still broadcast the result (may be empty) so subscribers know we tried
        broadcast(wsTopic, { type: "stop-times", code, data: result });
    }
}

export const timesRoutes = new Elysia({ prefix: "/api" })
    .get("/stops-times/:code", async ({ params: { code }, query: { company } }) => {
        return getCachedStopTimes(code, company as string | undefined);
    });
