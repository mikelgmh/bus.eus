import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { apiRoutes } from "./routes";
import { timesRoutes, getCachedStopTimes } from "./routes/times";
import { activeTopics, getTopicsWithSubscribers } from "./routes/ws";
import { startCronJobs } from "./cron";
import { runMigrations } from "./db/migrate";
import { downloadAndProcessNetex } from "./services/netex-sync";
import { syncAllRoutes } from "./services/wfs-routes";
import { logger } from "./lib/logger";
import { getAllProviders } from "./providers/registry";
import { setPublisher } from "./services/broadcast";

await runMigrations();

const app = new Elysia()
    .use(cors())
    .get("/", () => "Bus App API")
    .get("/health", () => ({ status: "ok", uptime: process.uptime() }))
    .use(apiRoutes)
    .use(timesRoutes)
    .ws("/ws", {
        open(ws) {
            const id = crypto.randomUUID();
            (ws as any).connId = id;
            (ws as any).topics = new Set<string>();
            ws.send({ type: "connected", id });
        },
        message(ws, raw) {
            const msg = raw as any;

            if (msg.type === "ping") {
                ws.send({ type: "pong" });
                return;
            }

            if (msg.type === "subscribe" && msg.topic) {
                if (msg.topic.startsWith("stop-times:")) {
                    (ws as any).subscribe(msg.topic);
                    if (!(ws as any).topics) (ws as any).topics = new Set<string>();
                    (ws as any).topics.add(msg.topic);
                    const id = (ws as any).connId;
                    if (!activeTopics.has(msg.topic)) activeTopics.set(msg.topic, new Set());
                    activeTopics.get(msg.topic)!.add(id);
                    const code = msg.topic.replace("stop-times:", "");
                    getCachedStopTimes(code).then((data) => {
                        ws.send({ type: "stop-times", code, data });
                    }).catch((e) => {
                        logger.error(e as Error, "WS fetch stop times error for %s", code);
                        ws.send({ type: "error", message: e.message });
                    });
                    } catch (e) {
                        logger.error(e as Error, "WS subscribe handler error");
                    }
                }
                return;
            }

            if (msg.type === "unsubscribe" && msg.topic) {
                ws.unsubscribe(msg.topic);
                (ws as any).topics?.delete(msg.topic);
                const id = (ws as any).connId;
                activeTopics.get(msg.topic)?.delete(id);
                if (activeTopics.get(msg.topic)?.size === 0) activeTopics.delete(msg.topic);
                return;
            }
        },
        close(ws) {
            const topics = (ws as any).topics as Set<string>;
            if (topics) {
                const id = (ws as any).connId;
                for (const topic of topics) {
                    activeTopics.get(topic)?.delete(id);
                    if (activeTopics.get(topic)?.size === 0) activeTopics.delete(topic);
                }
            }
        },
    })
    .listen(3000);

startCronJobs();

setPublisher((topic, data) => app.server?.publish(topic, data));
logger.info("WebSocket broadcast publisher ready");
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
