import { Elysia } from "elysia";
import {
    registerSubscription,
    createArrivalAlert,
    listArrivalAlerts,
    cancelArrivalAlert,
    getVapidPublicKey,
    hasVapidKeys,
} from "../services/push";
import { logger } from "../lib/logger";

export const pushRoutes = new Elysia({ prefix: "/api/push" })
    .get("/vapid-public-key", () => {
        const key = getVapidPublicKey();
        return { key, configured: hasVapidKeys() };
    })
    .post("/register", async ({ body }) => {
        const { endpoint, keys, deviceId } = body as any;
        if (!endpoint || !keys?.p256dh || !keys?.auth) {
            return new Response(JSON.stringify({ error: "endpoint y keys son obligatorios" }), { status: 400, headers: { "Content-Type": "application/json" } });
        }
        await registerSubscription({ endpoint, keys, deviceId });
        return { success: true };
    })
    .get("/alerts", async ({ query }) => {
        const deviceId = String(query.deviceId || "");
        if (!deviceId) return { data: [] };
        const data = await listArrivalAlerts(deviceId);
        return { data };
    })
    .post("/alerts", async ({ body }) => {
        const { deviceId, stopCode, company, line, destination, minutes } = body as any;
        if (!deviceId || !stopCode || !line) {
            return new Response(JSON.stringify({ error: "deviceId, stopCode y line son obligatorios" }), { status: 400, headers: { "Content-Type": "application/json" } });
        }
        if (!hasVapidKeys()) {
            return new Response(JSON.stringify({ error: "Las notificaciones no están configuradas en el servidor" }), { status: 503, headers: { "Content-Type": "application/json" } });
        }
        const id = await createArrivalAlert({ deviceId, stopCode, company, line, destination, minutes: Number(minutes) || 5 });
        logger.info({ deviceId, line, stopCode }, "push: arrival alert created");
        return { success: true, id };
    })
    .delete("/alerts/:id", async ({ params: { id }, query }) => {
        const deviceId = String(query.deviceId || "");
        const ok = await cancelArrivalAlert(Number(id), deviceId);
        return { success: ok };
    });
