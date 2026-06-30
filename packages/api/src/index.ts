import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { apiRoutes } from "./routes";
import { timesRoutes } from "./routes/times";
import { startCronJobs } from "./cron";
import { runMigrations } from "./db/migrate";
import { downloadAndProcessNetex } from "./services/netex-sync";
import { syncAllRoutes } from "./services/wfs-routes";
import { logger } from "./lib/logger";
import { getAllProviders } from "./providers/registry";

await runMigrations();

// Start server immediately, sync providers in background
const app = new Elysia()
    .use(cors())
    .get("/", () => "Bus App API")
    .get("/health", () => ({ status: "ok", uptime: process.uptime() }))
    .use(apiRoutes)
    .use(timesRoutes)
    .listen(3000);

startCronJobs();
logger.info("API running at http://localhost:3000");

// Background sync for providers that aren't run by cron
setTimeout(async () => {
    logger.info("Starting background provider syncs...");
    for (const provider of getAllProviders()) {
        if (provider.id !== "bizkaibus") {
            await provider.syncLines().catch((e) => logger.error(e, "%s lines sync failed", provider.id));
            await provider.syncStops().catch((e) => logger.error(e, "%s stops sync failed", provider.id));
        }
    }
    logger.info("Background provider syncs complete");
}, 1000);

export type App = typeof app;
