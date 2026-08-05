import webpush from "web-push";
import { db } from "../db";
import { pushSubscriptions, arrivalAlerts } from "../db/schema";
import { eq, and } from "drizzle-orm";
import { getCachedStopTimes } from "../routes/times";
import { logger } from "../lib/logger";

const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:privacidad@mikelgranero.com";

// Las claves VAPID se leen de forma perezosa (en cada uso) para que los tests
// puedan configurarlas sin depender del orden de carga de módulos.
export function hasVapidKeys(): boolean {
    return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function getVapidPublicKey(): string | null {
    return process.env.VAPID_PUBLIC_KEY || null;
}

let vapidConfigured = false;

function ensureVapid(): boolean {
    const pub = process.env.VAPID_PUBLIC_KEY;
    const priv = process.env.VAPID_PRIVATE_KEY;
    if (!pub || !priv) return false;
    if (!vapidConfigured) {
        webpush.setVapidDetails(VAPID_SUBJECT, pub, priv);
        vapidConfigured = true;
    }
    return true;
}

export interface SubscriptionInput {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    deviceId?: string;
}

export async function registerSubscription(sub: SubscriptionInput): Promise<void> {
    await db
        .insert(pushSubscriptions)
        .values({
            endpoint: sub.endpoint,
            p256dh: sub.keys.p256dh,
            auth: sub.keys.auth,
            deviceId: sub.deviceId || null,
        })
        .onConflictDoUpdate({
            target: pushSubscriptions.endpoint,
            set: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth,
                deviceId: sub.deviceId || null,
            },
        });
}

export interface ArrivalAlertInput {
    deviceId: string;
    stopCode: string;
    company?: string;
    line: string;
    destination?: string;
    minutes: number;
}

export async function createArrivalAlert(input: ArrivalAlertInput): Promise<number> {
    const [row] = await db
        .insert(arrivalAlerts)
        .values({
            deviceId: input.deviceId,
            stopCode: input.stopCode,
            company: input.company || null,
            line: input.line,
            destination: input.destination || null,
            minutes: Math.min(Math.max(Math.round(input.minutes) || 5, 1), 30),
            active: true,
        })
        .returning({ id: arrivalAlerts.id });
    return row!.id;
}

export async function listArrivalAlerts(deviceId: string) {
    return db.select().from(arrivalAlerts).where(and(eq(arrivalAlerts.deviceId, deviceId), eq(arrivalAlerts.active, true))).orderBy(arrivalAlerts.createdAt);
}

export async function cancelArrivalAlert(id: number, deviceId: string): Promise<boolean> {
    const rows = await db
        .update(arrivalAlerts)
        .set({ active: false })
        .where(and(eq(arrivalAlerts.id, id), eq(arrivalAlerts.deviceId, deviceId)))
        .returning({ id: arrivalAlerts.id });
    return rows.length > 0;
}

async function sendPush(endpoint: string, subscription: { p256dh: string; auth: string }, payload: object): Promise<"sent" | "gone" | "error"> {
    if (!ensureVapid()) {
        logger.warn("push: VAPID keys not configured, skipping send");
        return "error";
    }
    try {
        await webpush.sendNotification(
            { endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
            JSON.stringify(payload),
            { TTL: 300 },
        );
        return "sent";
    } catch (e: any) {
        // 404 / 410 → la suscripción ya no es válida
        if (e?.statusCode === 404 || e?.statusCode === 410) return "gone";
        logger.warn({ err: e?.message }, "push: send failed");
        return "error";
    }
}

/**
 * Comprueba las alertas de llegada activas y envía un push cuando el próximo
 * bus de la línea entra dentro de la ventana de minutos. Cada alerta es de
 * un solo uso: tras dispararse se desactiva (lastTriggeredAt + active=false).
 */
export async function checkArrivalAlerts(): Promise<void> {
    const alerts = await db.select().from(arrivalAlerts).where(eq(arrivalAlerts.active, true));
    if (alerts.length === 0) return;

    for (const alert of alerts) {
        try {
            if (alert.lastTriggeredAt) continue; // defensivo

            const times = await getCachedStopTimes(alert.stopCode, alert.company || undefined);
            const list = times as Array<{ minutes: number[]; destiny?: string; line?: string }>;
            if (!Array.isArray(list) || list.length === 0) continue;

            const matching = list.filter((t) => {
                if (t.line !== alert.line) return false;
                if (alert.destination && t.destiny && t.destiny !== alert.destination) return false;
                return true;
            });
            const nextMin = Math.min(...matching.map((t) => t.minutes?.[0] ?? Infinity));
            if (!isFinite(nextMin) || nextMin < 0 || nextMin > alert.minutes) continue;

            const subscriptions = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.deviceId, alert.deviceId));
            if (subscriptions.length === 0) {
                await db.update(arrivalAlerts).set({ active: false }).where(eq(arrivalAlerts.id, alert.id));
                continue;
            }

            const now = new Date();
            for (const sub of subscriptions) {
                const status = await sendPush(sub.endpoint, { p256dh: sub.p256dh, auth: sub.auth }, {
                    type: "arrival",
                    stopCode: alert.stopCode,
                    line: alert.line,
                    destination: alert.destination,
                    minutes: nextMin,
                    title: `Bus ${alert.line}`,
                    body: alert.destination
                        ? `El bus ${alert.line} hacia ${alert.destination} llega en ${nextMin} min`
                        : `El bus ${alert.line} llega en ${nextMin} min`,
                });
                if (status === "gone") {
                    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sub.endpoint));
                }
            }

            await db.update(arrivalAlerts).set({ active: false, lastTriggeredAt: now }).where(eq(arrivalAlerts.id, alert.id));
            logger.info({ id: alert.id, line: alert.line, stop: alert.stopCode, minutes: nextMin }, "push: arrival alert triggered");
        } catch (e) {
            logger.warn({ err: (e as Error).message, id: alert.id }, "push: check alert failed");
        }
    }
}
