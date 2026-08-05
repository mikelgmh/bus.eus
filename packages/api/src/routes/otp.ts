import { Elysia } from "elysia";
import { planRoute, geocode, reverseGeocode } from "../services/otp";
import { cache } from "../services/cache";
import { logger } from "../lib/logger";

function parseCoord(value: string | undefined, name: string): number | null {
    const n = parseFloat(value as string);
    if (isNaN(n)) return null;
    return n;
}

export const otpRoutes = new Elysia({ prefix: "/api" })
    .get("/plan", async ({ query }) => {
        const fromLat = parseCoord(query.fromLat as string, "fromLat");
        const fromLon = parseCoord(query.fromLon as string, "fromLon");
        const toLat = parseCoord(query.toLat as string, "toLat");
        const toLon = parseCoord(query.toLon as string, "toLon");
        if (fromLat === null || fromLon === null || toLat === null || toLon === null) {
            return new Response(JSON.stringify({ error: "fromLat, fromLon, toLat and toLon are required" }), { status: 400, headers: { "Content-Type": "application/json" } });
        }

        const cacheKey = `plan:${[fromLat, fromLon, toLat, toLon, query.time, query.arriveBy, query.modes].join("|")}`;
        const cached = cache.get(cacheKey);
        if (cached) return cached;

        try {
            const modes = query.modes ? String(query.modes).split(",").map((m) => m.trim()).filter(Boolean) : undefined;
            const result = await planRoute({
                fromLat,
                fromLon,
                toLat,
                toLon,
                time: query.time as string | undefined,
                arriveBy: query.arriveBy === "true" || query.arriveBy === "1",
                numItineraries: query.numItineraries ? parseInt(query.numItineraries as string, 10) : undefined,
                maxWalkDistance: query.maxWalkDistance ? parseFloat(query.maxWalkDistance as string) : undefined,
                modes,
            });
            cache.set(cacheKey, result, 30_000);
            return result;
        } catch (e) {
            logger.warn(e, "plan route failed");
            const msg = (e as Error).message;
            const unreachable = /Unable to connect|fetch failed|ECONNREFUSED|ENOTFOUND/i.test(msg);
            return new Response(JSON.stringify({ error: unreachable ? "El servicio de planificación (OTP) no está disponible" : msg }), {
                status: unreachable ? 503 : 502,
                headers: { "Content-Type": "application/json" },
            });
        }
    })
    .get("/geocode", async ({ query }) => {
        const q = String(query.q || "").trim();
        if (!q) return new Response(JSON.stringify({ error: "q is required" }), { status: 400, headers: { "Content-Type": "application/json" } });
        const lat = parseCoord(query.lat as string, "lat");
        const lon = parseCoord(query.lon as string, "lon");
        try {
            const results = await geocode(q, query.limit ? parseInt(query.limit as string, 10) : 5, {
                lat: lat ?? undefined,
                lon: lon ?? undefined,
                radius: query.radius ? parseFloat(query.radius as string) : undefined,
            });
            return { data: results };
        } catch (e) {
            logger.warn(e, "geocode failed");
            return new Response(JSON.stringify({ error: (e as Error).message }), { status: 502, headers: { "Content-Type": "application/json" } });
        }
    })
    .get("/geocode/reverse", async ({ query }) => {
        const lat = parseCoord(query.lat as string, "lat");
        const lon = parseCoord(query.lon as string, "lon");
        if (lat === null || lon === null) {
            return new Response(JSON.stringify({ error: "lat and lon are required" }), { status: 400, headers: { "Content-Type": "application/json" } });
        }
        try {
            const result = await reverseGeocode(lat, lon);
            return result ? { data: result } : new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
        } catch (e) {
            logger.warn(e, "reverse geocode failed");
            return new Response(JSON.stringify({ error: (e as Error).message }), { status: 502, headers: { "Content-Type": "application/json" } });
        }
    });
