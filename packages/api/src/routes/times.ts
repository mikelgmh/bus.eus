import { Elysia } from "elysia";
import { getProvider, getAllProviders } from "../providers/registry";
import { cache } from "../services/cache";
import { broadcast } from "../services/broadcast";
import { logger } from "../lib/logger";

const pendingRequests = new Map<string, Promise<unknown[]>>();
const pendingProviders = new Map<string, Set<string>>(); // code → Set<providerId>
const PROVIDER_TIMEOUT = 65_000;

async function fetchWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            fn(),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
            }),
        ]);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

async function firstSuccessfulResult(code: string): Promise<unknown[]> {
    const providers = getAllProviders();
    let pendingForCode = pendingProviders.get(code);
    if (!pendingForCode) {
        pendingForCode = new Set();
        pendingProviders.set(code, pendingForCode);
    }

    logger.info({ code, providers: providers.map((p) => p.id), pending: [...pendingForCode] }, "firstSuccessfulResult: starting");

    return new Promise((resolve) => {
        let settled = 0;
        let resolved = false;
        let total = 0;
        const start = Date.now();

        for (const p of providers) {
            if (pendingForCode!.has(p.id)) {
                logger.info({ code, provider: p.id }, "firstSuccessfulResult: skipping, already pending");
                continue;
            }
            total++;
            pendingForCode!.add(p.id);
            const providerStart = Date.now();
            fetchWithTimeout(() => p.fetchStopTimes(code), PROVIDER_TIMEOUT)
                .then((result) => {
                    logger.info({ code, provider: p.id, elapsed: Date.now() - providerStart, resultLength: result.length }, "firstSuccessfulResult: provider completed");
                    if (!resolved && result.length > 0) {
                        resolved = true;
                        logger.info({ code, provider: p.id, elapsed: Date.now() - start }, "firstSuccessfulResult: resolved with data");
                        resolve(result);
                    }
                })
                .catch((e) => {
                    logger.warn({ code, provider: p.id, err: (e as Error).message }, "firstSuccessfulResult: provider failed");
                })
                .finally(() => {
                    pendingForCode!.delete(p.id);
                    if (pendingForCode!.size === 0) pendingProviders.delete(code);
                    settled++;
                    if (settled === total && !resolved) {
                        logger.warn({ code, elapsed: Date.now() - start }, "firstSuccessfulResult: all providers exhausted, returning empty");
                        resolve([]);
                    }
                });
        }

        if (total === 0) {
            logger.warn({ code, pending: [...pendingForCode] }, "firstSuccessfulResult: all providers were pending, returning empty");
            pendingProviders.delete(code);
            resolve([]);
        }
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
 * @param code - The stop code (e.g., "6104")
 * @param fullTopic - The exact topic to broadcast to (e.g., "stop-times:kbus:6104").
 *                    If omitted, uses "stop-times:{code}".
 */
export async function refreshStopTimes(code: string, fullTopic?: string): Promise<void> {
    const start = Date.now();
    const parts = fullTopic ? fullTopic.replace("stop-times:", "").split(":") : [];
    const company = parts.length > 1 ? parts[0] : undefined;
    logger.info({ code, fullTopic, company }, "refreshStopTimes: fetching from providers");
    let result: unknown[];
    if (company) {
        const provider = getProvider(company);
        result = provider ? await fetchWithTimeout(() => provider.fetchStopTimes(code), PROVIDER_TIMEOUT) : [];
    } else {
        result = await firstSuccessfulResult(code);
    }
    const elapsed = Date.now() - start;
    const wsTopic = fullTopic || `stop-times:${code}`;
    logger.info({ code, fullTopic, company, elapsed, dataLength: result.length, wsTopic }, "refreshStopTimes: got result, broadcasting");
    if (result.length > 0) {
        const cacheKey = company ? `stops-times:${company}:${code}` : `stops-times:${code}`;
        cache.set(cacheKey, result);
        broadcast(wsTopic, { type: "stop-times", code, data: result });
    } else {
        broadcast(wsTopic, { type: "stop-times", code, data: result });
    }
    logger.info({ code, wsTopic, elapsed }, "refreshStopTimes: broadcast complete");
}

export const timesRoutes = new Elysia({ prefix: "/api" })
    .get("/stops-times/:code", async ({ params: { code }, query: { company } }) => {
        return getCachedStopTimes(code, company as string | undefined);
    });
