import { Elysia } from "elysia";
import { getProvider, getAllProviders } from "../providers/registry";

export const timesRoutes = new Elysia({ prefix: "/api" })
    .get("/stops-times/:code", async ({ params: { code }, query: { company } }) => {
        if (company) {
            const provider = getProvider(company);
            if (provider) return provider.fetchStopTimes(code);
            return [];
        }

        // Try all providers in parallel, return first non-empty result
        const providers = getAllProviders();
        const results = await Promise.allSettled(
            providers.map((p) => p.fetchStopTimes(code))
        );
        for (const r of results) {
            if (r.status === "fulfilled" && r.value.length > 0) return r.value;
        }
        return [];
    });
