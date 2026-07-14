import { syncAll, syncVehiclePositions, syncAlerts, syncTripUpdates } from "../services/sync";
import { syncAllRoutes } from "../services/wfs-routes";
import { refreshStopTimes } from "../routes/times";
import { getTopicsWithSubscribers } from "../routes/ws";
import { cache } from "../services/cache";
import { broadcast } from "../services/broadcast";
import { logger } from "../lib/logger";

const VEHICLE_INTERVAL = 30_000;
const FULL_SYNC_INTERVAL = 3_600_000;
const ALERTS_INTERVAL = 120_000;
const STOP_TIMES_INTERVAL = 30_000;

let fullSyncTimer: ReturnType<typeof setInterval> | null = null;
let vehicleTimer: ReturnType<typeof setInterval> | null = null;
let alertsTimer: ReturnType<typeof setInterval> | null = null;
let stopTimesTimer: ReturnType<typeof setInterval> | null = null;

async function refreshPopularStops() {
    const topics = getTopicsWithSubscribers();
    await Promise.all(topics
        .filter((t) => t.startsWith("stop-times:"))
        .map((t) => {
            // Extract just the stop code: topic can be "stop-times:CODE" or "stop-times:COMPANY:CODE"
            const parts = t.split(":");
            return parts[parts.length - 1]; // Always take the last segment
        })
        .map((code) =>
            refreshStopTimes(code).catch((e) =>
                logger.error(e, "Failed to refresh stop times for %s", code)
            )
        )
    );
}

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

    stopTimesTimer = setInterval(refreshPopularStops, STOP_TIMES_INTERVAL);
}

export function stopCronJobs() {
    if (fullSyncTimer) clearInterval(fullSyncTimer);
    if (vehicleTimer) clearInterval(vehicleTimer);
    if (alertsTimer) clearInterval(alertsTimer);
    if (stopTimesTimer) clearInterval(stopTimesTimer);
}
