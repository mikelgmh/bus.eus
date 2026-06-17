import { syncAll, syncVehiclePositions, syncAlerts, syncTripUpdates } from "../services/sync";
import { syncAllRoutes } from "../services/wfs-routes";
import { logger } from "../lib/logger";

const VEHICLE_INTERVAL = 30_000;
const FULL_SYNC_INTERVAL = 3_600_000;
const ALERTS_INTERVAL = 120_000;

let fullSyncTimer: ReturnType<typeof setInterval> | null = null;
let vehicleTimer: ReturnType<typeof setInterval> | null = null;
let alertsTimer: ReturnType<typeof setInterval> | null = null;

export function startCronJobs() {
    logger.info("Starting scheduled jobs");

    syncAll().catch((e) => logger.error(e, "Initial sync failed"));
    syncVehiclePositions().catch((e) => logger.error(e, "Initial vehicle sync failed"));
    syncAlerts().catch((e) => logger.error(e, "Initial alerts sync failed"));
    syncTripUpdates().catch((e) => logger.error(e, "Initial trip updates sync failed"));

    fullSyncTimer = setInterval(() => {
        syncAll().catch((e) => logger.error(e, "Full sync failed"));
    }, FULL_SYNC_INTERVAL);

    vehicleTimer = setInterval(() => {
        syncVehiclePositions().catch((e) => logger.error(e, "Vehicle sync failed"));
    }, VEHICLE_INTERVAL);

    alertsTimer = setInterval(() => {
        Promise.all([
            syncAlerts().catch((e) => logger.error(e, "Alerts sync failed")),
            syncTripUpdates().catch((e) => logger.error(e, "Trip updates sync failed")),
        ]);
    }, ALERTS_INTERVAL);
}

export function stopCronJobs() {
    if (fullSyncTimer) clearInterval(fullSyncTimer);
    if (vehicleTimer) clearInterval(vehicleTimer);
    if (alertsTimer) clearInterval(alertsTimer);
}
