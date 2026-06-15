import { syncAll, syncVehiclePositions, syncAlerts, syncTripUpdates } from "../services/sync";

const VEHICLE_INTERVAL = 30_000;
const FULL_SYNC_INTERVAL = 3_600_000;
const ALERTS_INTERVAL = 120_000;

let fullSyncTimer: ReturnType<typeof setInterval> | null = null;
let vehicleTimer: ReturnType<typeof setInterval> | null = null;
let alertsTimer: ReturnType<typeof setInterval> | null = null;

export function startCronJobs() {
    console.log("[cron] Starting scheduled jobs");

    syncAll().catch((e) => console.error("[cron] Initial sync failed:", e));
    syncVehiclePositions().catch((e) => console.error("[cron] Initial vehicle sync failed:", e));
    syncAlerts().catch((e) => console.error("[cron] Initial alerts sync failed:", e));
    syncTripUpdates().catch((e) => console.error("[cron] Initial trip updates sync failed:", e));

    fullSyncTimer = setInterval(() => {
        syncAll().catch((e) => console.error("[cron] Full sync failed:", e));
    }, FULL_SYNC_INTERVAL);

    vehicleTimer = setInterval(() => {
        syncVehiclePositions().catch((e) => console.error("[cron] Vehicle sync failed:", e));
    }, VEHICLE_INTERVAL);

    alertsTimer = setInterval(() => {
        Promise.all([
            syncAlerts().catch((e) => console.error("[cron] Alerts sync failed:", e)),
            syncTripUpdates().catch((e) => console.error("[cron] Trip updates sync failed:", e)),
        ]);
    }, ALERTS_INTERVAL);
}

export function stopCronJobs() {
    if (fullSyncTimer) clearInterval(fullSyncTimer);
    if (vehicleTimer) clearInterval(vehicleTimer);
    if (alertsTimer) clearInterval(alertsTimer);
}
