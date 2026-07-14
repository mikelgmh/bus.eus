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
    const stopTopics = topics.filter((t) => t.startsWith("stop-times:"));
    if (stopTopics.length === 0) {
        logger.info("cron: no active stop-times topics to refresh");
        return;
    }
    logger.info({ topicCount: stopTopics.length, topics: stopTopics }, "cron: refreshing stop times");

    const results = await Promise.allSettled(
        stopTopics.map((fullTopic) => {
            const parts = fullTopic.split(":");
            const code = parts[parts.length - 1];
            return refreshStopTimes(code, fullTopic).catch((e) => {
                logger.error({ err: e, code, fullTopic }, "cron: refresh failed for stop");
            });
        })
    );

    const succeeded = results.filter((r) => r.status === "fulfilled").length;
    logger.info({ total: stopTopics.length, succeeded }, "cron: stop times refresh cycle complete");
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
