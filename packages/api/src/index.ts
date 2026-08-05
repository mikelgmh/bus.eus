import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { apiRoutes } from "./routes";
import { timesRoutes, getCachedStopTimes } from "./routes/times";
import { otpRoutes } from "./routes/otp";
import { pushRoutes } from "./routes/push";
import { adminRoutes } from "./routes/admin";
import { activeTopics, getTopicsWithSubscribers, incrementConnections, decrementConnections } from "./routes/ws";
import { startCronJobs } from "./cron";
import { runMigrations } from "./db/migrate";
import { downloadAndProcessNetex } from "./services/netex-sync";
import { syncAllRoutes } from "./services/wfs-routes";
import { recordSync, shouldSyncGtfs, syncAll } from "./services/sync";
import { logger } from "./lib/logger";
import { getAllProviders } from "./providers/registry";
import { syncOtpFeedsAndMaybeRebuild, shouldManageOtpData } from "./services/otp";
import { setPublisher } from "./services/broadcast";
import { auth } from "./utils/auth";

runMigrations().catch((e) => logger.warn(e, "Migration failed, continuing..."));

const app = new Elysia()
    .use(cors({
        origin: true,
        credentials: true,
        allowedHeaders: ["Content-Type", "Authorization"],
        methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    }))
    .get("/", () => "Bus App API")
    .get("/health", () => ({ status: "ok", uptime: process.uptime() }))
    .use(apiRoutes)
    .use(timesRoutes)
    .use(otpRoutes)
    .use(pushRoutes)
    .use(adminRoutes)
    .mount(auth.handler)
    .ws("/ws", {
        open(ws) {
            incrementConnections();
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
                    const parts = msg.topic.replace("stop-times:", "").split(":");
                    const code = parts[parts.length - 1];
                    const company = parts.length > 1 ? parts[0] : undefined;
                    getCachedStopTimes(code, company).then((data) => {
                        ws.send({ type: "stop-times", code, data });
                    }).catch((e) => {
                        logger.error(e as Error, "WS fetch stop times error for %s", code);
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
            decrementConnections();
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

// Ensure admin user exists on startup
const ADMIN_EMAIL = Bun.env.ADMIN_EMAIL || "mikelgmh@gmail.com";
const ADMIN_PASSWORD = Bun.env.ADMIN_PASSWORD;

if (!ADMIN_PASSWORD) {
    logger.error("ADMIN_PASSWORD environment variable is required but not set. Admin user will not be created.");
} else {
    setTimeout(async () => {
        try {
            const { db } = await import("./db");
            const { user, account } = await import("./db/schema/auth-schema");
            const { eq, and } = await import("drizzle-orm");
            const crypto = await import("node:crypto");
            const { hashPassword } = await import("better-auth/crypto");
            const existing = await db.select({ id: user.id }).from(user).where(eq(user.email, ADMIN_EMAIL)).limit(1);
            const now = new Date();

            if (!existing.length) {
                const userId = crypto.randomUUID();
                const hashedPassword = await hashPassword(ADMIN_PASSWORD);
                await db.insert(user).values({
                    id: userId,
                    name: "Admin",
                    email: ADMIN_EMAIL,
                    emailVerified: true,
                    role: "admin",
                    createdAt: now,
                    updatedAt: now,
                });
                await db.insert(account).values({
                    id: crypto.randomUUID(),
                    accountId: ADMIN_EMAIL,
                    providerId: "credential",
                    userId,
                    password: hashedPassword,
                    createdAt: now,
                    updatedAt: now,
                });
                logger.info("Admin user created: %s", ADMIN_EMAIL);
            } else {
                await db.update(user).set({ role: "admin" }).where(eq(user.email, ADMIN_EMAIL));
                // Always ensure password is correctly hashed
                const hashedPassword = await hashPassword(ADMIN_PASSWORD);
                const existingAccount = await db.select({ id: account.id }).from(account)
                    .where(and(eq(account.userId, existing[0].id), eq(account.providerId, "credential"))).limit(1);
                if (existingAccount.length) {
                    await db.update(account).set({ password: hashedPassword, updatedAt: now })
                        .where(eq(account.id, existingAccount[0].id));
                } else {
                    await db.insert(account).values({
                        id: crypto.randomUUID(),
                        accountId: ADMIN_EMAIL,
                        providerId: "credential",
                        userId: existing[0].id,
                        password: hashedPassword,
                        createdAt: now,
                        updatedAt: now,
                    });
                }
            }
        } catch (e) {
            logger.warn(e, "Could not ensure admin user exists");
        }
    }, 3000);
}

// Background sync on startup: only fetch GTFS if data is older than 24h or missing.
setTimeout(async () => {
    logger.info("Starting background provider syncs...");
    for (const provider of getAllProviders()) {
        try {
            const needsSync = await shouldSyncGtfs(provider.id);
            if (!needsSync) {
                logger.info("%s: GTFS data is fresh, skipping startup sync", provider.id);
                continue;
            }
            if (provider.id === "bizkaibus") {
                await syncAll();
            } else {
                await provider.syncLines();
                await provider.syncStops();
            }
            await recordSync(provider.id, "gtfs", "success");
        } catch (e: any) {
            logger.error(e, "%s background GTFS sync failed", provider.id);
            await recordSync(provider.id, "gtfs", "error", e?.message);
        }
    }
    logger.info("Background provider syncs complete");
    if (shouldManageOtpData()) {
        try {
            await syncOtpFeedsAndMaybeRebuild();
        } catch (e) {
            logger.error(e, "OTP feed sync failed on startup");
        }
    } else {
        logger.info("OTP data management disabled (OTP_MANAGE_DATA=false), skipping feed sync");
    }
}, 1000);

export type App = typeof app;
