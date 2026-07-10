import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { apiRoutes } from "./routes";
import { timesRoutes, getCachedStopTimes } from "./routes/times";
import { adminRoutes } from "./routes/admin";
import { activeTopics, getTopicsWithSubscribers } from "./routes/ws";
import { startCronJobs } from "./cron";
import { runMigrations } from "./db/migrate";
import { downloadAndProcessNetex } from "./services/netex-sync";
import { syncAllRoutes } from "./services/wfs-routes";
import { logger } from "./lib/logger";
import { getAllProviders } from "./providers/registry";
import { setPublisher } from "./services/broadcast";
import { auth } from "./utils/auth";

await runMigrations();

const app = new Elysia()
    .use(cors({
        origin: ["https://bus.eus", "http://localhost:4321", "http://localhost:3000", "https://api.bus.eus"],
        credentials: true,
        allowedHeaders: ["Content-Type", "Authorization", "Cookie"],
    }))
    .get("/", () => "Bus App API")
    .get("/health", () => ({ status: "ok", uptime: process.uptime() }))
    .use(apiRoutes)
    .use(timesRoutes)
    .use(adminRoutes)
    .mount(auth.handler)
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

// Auto-create admin user on startup
const ADMIN_EMAIL = Bun.env.ADMIN_EMAIL || "mikelgmh@gmail.com";
const ADMIN_PASSWORD = Bun.env.ADMIN_PASSWORD || "admin1234";
setTimeout(async () => {
    try {
        const { auth } = await import("./utils/auth");
        const { db } = await import("./db");
        const { user } = await import("./db/schema/auth-schema");
        const { eq } = await import("drizzle-orm");

        const existing = await db.select({ id: user.id }).from(user).where(eq(user.email, ADMIN_EMAIL)).limit(1);
        if (!existing.length) {
            const created = await auth.api.signUpEmail({
                body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: "Admin" },
            });
            if (created?.user) {
                await db.update(user).set({ role: "admin" }).where(eq(user.email, ADMIN_EMAIL));
                logger.info("Admin user created: %s", ADMIN_EMAIL);
            }
        } else {
            await db.update(user).set({ role: "admin" }).where(eq(user.email, ADMIN_EMAIL));
        }
    } catch (e) {
        logger.warn(e, "Could not auto-create admin user (may already exist)");
    }
}, 3000);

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
