import { Elysia } from "elysia";
import { getProvider, getAllProviders } from "../providers/registry";
import { cache } from "../services/cache";
import { broadcast } from "../services/broadcast";

const pendingRequests = new Map<string, Promise<unknown[]>>();
const PROVIDER_TIMEOUT = 65_000;

async function fetchWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
    return Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), timeoutMs)
        ),
    ]);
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

        const providers = getAllProviders();
        const results = await Promise.allSettled(
            providers.map((p) =>
                fetchWithTimeout(() => p.fetchStopTimes(code), PROVIDER_TIMEOUT)
            )
        );
        for (const r of results) {
            if (r.status === "fulfilled" && r.value.length > 0) {
                cache.set(cacheKey, r.value);
                broadcast(wsTopic, { type: "stop-times", code, data: r.value });
                return r.value;
            }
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

export const timesRoutes = new Elysia({ prefix: "/api" })
    .get("/stops-times/:code", async ({ params: { code }, query: { company } }) => {
        return getCachedStopTimes(code, company as string | undefined);
    });
