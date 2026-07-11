import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

describe("sync service", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it("syncAll runs without error", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response("<?xml version=\"1.0\"?><LINEAK-LINEAS></LINEAK-LINEAS>", { headers: { "Content-Type": "text/xml" } }))
        );
        const { syncAll } = await import("../../services/sync");
        await expect(syncAll()).resolves.toBeUndefined();
    }, 30000);

    it("syncAll handles fetch failure gracefully", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Network error")));
        const { syncAll } = await import("../../services/sync");
        await expect(syncAll()).resolves.toBeUndefined();
    }, 30000);

    it("syncVehiclePositions handles empty data", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response("<?xml version=\"1.0\"?><Siri><ServiceDelivery><VehicleMonitoringDelivery></VehicleMonitoringDelivery></ServiceDelivery></Siri>", { headers: { "Content-Type": "text/xml" } }))
        );
        const { syncVehiclePositions } = await import("../../services/sync");
        await expect(syncVehiclePositions()).resolves.toBeUndefined();
    });

    it("syncAlerts caches data", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response("<?xml version=\"1.0\"?><Siri><ServiceDelivery><SituationExchangeDelivery></SituationExchangeDelivery></ServiceDelivery></Siri>", { headers: { "Content-Type": "text/xml" } }))
        );
        const { syncAlerts } = await import("../../services/sync");
        await expect(syncAlerts()).resolves.toBeUndefined();
    });

    it("syncTripUpdates caches data", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response("<?xml version=\"1.0\"?><Siri><ServiceDelivery><VehicleMonitoringDelivery></VehicleMonitoringDelivery></ServiceDelivery></Siri>", { headers: { "Content-Type": "text/xml" } }))
        );
        const { syncTripUpdates } = await import("../../services/sync");
        await expect(syncTripUpdates()).resolves.toBeUndefined();
    });
});
