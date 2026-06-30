import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { apiRoutes } from "./routes";
import { startCronJobs } from "./cron";
import { runMigrations } from "./db/migrate";
import { downloadAndProcessNetex } from "./services/netex-sync";
import { syncAllRoutes } from "./services/wfs-routes";
import { logger } from "./lib/logger";
import { getAllProviders } from "./providers/registry";

await runMigrations();

logger.info("Starting initial data sync...");
await downloadAndProcessNetex().catch((e) => logger.error(e, "NeTEx sync failed"));
logger.info("NeTEx sync complete, syncing routes...");
await syncAllRoutes().catch((e) => logger.error(e, "WFS routes sync failed"));

// Sync all transport providers (Bizkaibus sync is handled by syncAll/syncStops above)
for (const provider of getAllProviders()) {
    if (provider.id !== "bizkaibus") {
        await provider.syncLines().catch((e) => logger.error(e, "%s lines sync failed", provider.id));
        await provider.syncStops().catch((e) => logger.error(e, "%s stops sync failed", provider.id));
    }
}
logger.info("Initial data sync complete");

const app = new Elysia()
    .use(cors())
    .get("/", () => "Bus App API")
    .get("/health", () => ({ status: "ok", uptime: process.uptime() }))
    .use(apiRoutes)
    .listen(3000);

startCronJobs();
logger.info("API running at http://localhost:3000");
export type App = typeof app;
