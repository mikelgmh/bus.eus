import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

// web-push necesita VAPID configurado para que sendPush llegue a enviar.
process.env.VAPID_PUBLIC_KEY = "test-public-key";
process.env.VAPID_PRIVATE_KEY = "test-private-key";
process.env.VAPID_SUBJECT = "mailto:test@bus.eus";

const sendNotificationMock = mock(async () => ({ statusCode: 201 }));

let mockTimes: Array<{ line: string; minutes: number[]; destiny?: string }> = [];

// Mock de web-push y de getCachedStopTimes ANTES de importar el servicio.
mock.module("web-push", () => ({
    default: {
        setVapidDetails: () => {},
        sendNotification: sendNotificationMock,
    },
}));

mock.module("../../routes/times", () => ({
    getCachedStopTimes: async () => mockTimes,
}));

const { db } = await import("../../db");
const { pushSubscriptions, arrivalAlerts } = await import("../../db/schema");
const { eq } = await import("drizzle-orm");
const push = await import("../../services/push");

const DEVICE = "test-device";
const ENDPOINT = "https://example.com/push/test-endpoint";

async function cleanup() {
    sendNotificationMock.mockClear();
    mockTimes = [];
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, ENDPOINT));
    await db.delete(arrivalAlerts).where(eq(arrivalAlerts.deviceId, DEVICE));
}

describe("push service", () => {
    beforeEach(cleanup);
    afterEach(cleanup);

    it("exposes VAPID configuration", () => {
        expect(push.hasVapidKeys()).toBe(true);
        expect(push.getVapidPublicKey()).toBe("test-public-key");
    });

    it("registers a push subscription", async () => {
        await push.registerSubscription({ endpoint: ENDPOINT, keys: { p256dh: "a", auth: "b" }, deviceId: DEVICE });
        const rows = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, ENDPOINT));
        expect(rows).toHaveLength(1);
        expect(rows[0].deviceId).toBe(DEVICE);
        expect(rows[0].p256dh).toBe("a");
    });

    it("creates, lists and cancels arrival alerts", async () => {
        const id = await push.createArrivalAlert({ deviceId: DEVICE, stopCode: "0507", company: "bizkaibus", line: "A1", destination: "Bilbao", minutes: 5 });
        const alerts = await push.listArrivalAlerts(DEVICE);
        expect(alerts).toHaveLength(1);
        expect(alerts[0].id).toBe(id);
        expect(alerts[0].active).toBe(true);

        const cancelled = await push.cancelArrivalAlert(id, DEVICE);
        expect(cancelled).toBe(true);
        expect(await push.listArrivalAlerts(DEVICE)).toHaveLength(0);
    });

    it("clamps the alert minutes window to [1, 30]", async () => {
        const id = await push.createArrivalAlert({ deviceId: DEVICE, stopCode: "0507", line: "A1", minutes: 999 });
        const alerts = await push.listArrivalAlerts(DEVICE);
        expect(alerts[0].id).toBe(id);
        expect(alerts[0].minutes).toBe(30);
    });

    it("triggers a push when the next bus is within the window and deactivates (one-shot)", async () => {
        await push.registerSubscription({ endpoint: ENDPOINT, keys: { p256dh: "a", auth: "b" }, deviceId: DEVICE });
        await push.createArrivalAlert({ deviceId: DEVICE, stopCode: "0507", company: "bizkaibus", line: "A1", destination: "Bilbao", minutes: 5 });
        mockTimes = [{ line: "A1", minutes: [3, 20], destiny: "Bilbao" }];

        await push.checkArrivalAlerts();

        expect(sendNotificationMock).toHaveBeenCalledTimes(1);
        const payload = JSON.parse(sendNotificationMock.mock.calls[0][1]);
        expect(payload.type).toBe("arrival");
        expect(payload.line).toBe("A1");
        expect(payload.minutes).toBe(3);

        // La alerta se desactiva tras dispararse (un solo uso).
        expect(await push.listArrivalAlerts(DEVICE)).toHaveLength(0);
    });

    it("does NOT trigger when the next bus is further away than the window", async () => {
        await push.registerSubscription({ endpoint: ENDPOINT, keys: { p256dh: "a", auth: "b" }, deviceId: DEVICE });
        await push.createArrivalAlert({ deviceId: DEVICE, stopCode: "0507", company: "bizkaibus", line: "A1", minutes: 5 });
        mockTimes = [{ line: "A1", minutes: [12], destiny: "Bilbao" }];

        await push.checkArrivalAlerts();

        expect(sendNotificationMock).not.toHaveBeenCalled();
        // La alerta sigue activa.
        expect(await push.listArrivalAlerts(DEVICE)).toHaveLength(1);
    });

    it("ignores other lines and respects the destination filter", async () => {
        await push.registerSubscription({ endpoint: ENDPOINT, keys: { p256dh: "a", auth: "b" }, deviceId: DEVICE });
        await push.createArrivalAlert({ deviceId: DEVICE, stopCode: "0507", company: "bizkaibus", line: "A1", destination: "Bilbao", minutes: 5 });
        mockTimes = [
            { line: "A1", minutes: [2], destiny: "Getxo" }, // distinto destino
            { line: "A2", minutes: [1], destiny: "Bilbao" }, // distinta línea
        ];

        await push.checkArrivalAlerts();

        expect(sendNotificationMock).not.toHaveBeenCalled();
    });

    it("removes a subscription when the endpoint is gone (410)", async () => {
        await push.registerSubscription({ endpoint: ENDPOINT, keys: { p256dh: "a", auth: "b" }, deviceId: DEVICE });
        await push.createArrivalAlert({ deviceId: DEVICE, stopCode: "0507", line: "A1", minutes: 5 });
        mockTimes = [{ line: "A1", minutes: [1], destiny: "" }];

        sendNotificationMock.mockImplementation(async () => {
            throw Object.assign(new Error("gone"), { statusCode: 410 });
        });

        await push.checkArrivalAlerts();

        const rows = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, ENDPOINT));
        expect(rows).toHaveLength(0);
        sendNotificationMock.mockImplementation(async () => ({ statusCode: 201 }));
    });
});
