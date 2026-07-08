import { Elysia } from "elysia";
import { getProvider, getAllProviders } from "../providers/registry";
import { cache } from "../services/cache";
import { broadcast } from "../services/broadcast";

const pendingRequests = new Map<string, Promise<unknown[]>>();
const PROVIDER_TIMEOUT = 8_000;

async function fetchWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
    return Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), timeoutMs)
        ),
    ]);
}

export async function getCachedStopTimes(code: string): Promise<unknown[]> {
    const cached = cache.get<unknown[]>(`stops-times:${code}`);
    if (cached) return cached;

    const pending = pendingRequests.get(code);
    if (pending) return pending;

    const promise = (async () => {
        const providers = getAllProviders();
        const results = await Promise.allSettled(
            providers.map((p) =>
                fetchWithTimeout(() => p.fetchStopTimes(code), PROVIDER_TIMEOUT)
            )
        );
        for (const r of results) {
            if (r.status === "fulfilled" && r.value.length > 0) {
                cache.set(`stops-times:${code}`, r.value);
                broadcast(`stop-times:${code}`, { type: "stop-times", code, data: r.value });
                return r.value;
            }
        }
        return [];
    })();

    pendingRequests.set(code, promise);
    try {
        const result = await promise;
        return result;
    } finally {
        pendingRequests.delete(code);
    }
}

export const timesRoutes = new Elysia({ prefix: "/api" })
    .get("/stops-times/:code", async ({ params: { code }, query: { company } }) => {
        if (company) {
            const provider = getProvider(company);
            if (provider) return provider.fetchStopTimes(code);
            return [];
        }
        return getCachedStopTimes(code);
    });
