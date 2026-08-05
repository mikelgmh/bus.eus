import { syncAll, syncVehiclePositions, syncAlerts, syncTripUpdates, recordSync, shouldSyncGtfs } from "../services/sync";
import { syncAllRoutes } from "../services/wfs-routes";
import { refreshStopTimes } from "../routes/times";
import { checkArrivalAlerts } from "../services/push";
import { getTopicsWithSubscribers, getActiveConnectionCount } from "../routes/ws";
import { getAllProviders } from "../providers/registry";
import { syncOtpFeedsAndMaybeRebuild, shouldManageOtpData } from "../services/otp";
import { cache } from "../services/cache";
import { broadcast } from "../services/broadcast";
import { logger } from "../lib/logger";

const VEHICLE_INTERVAL = 30_000;
const FULL_SYNC_INTERVAL = 24 * 60 * 60 * 1000;
const ALERTS_INTERVAL = 120_000;
const STOP_TIMES_INTERVAL = 30_000;

let fullSyncTimer: ReturnType<typeof setTimeout> | null = null;
let vehicleTimer: ReturnType<typeof setTimeout> | null = null;
let alertsTimer: ReturnType<typeof setTimeout> | null = null;
let stopTimesTimer: ReturnType<typeof setTimeout> | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;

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

    const runFullSync = async () => {
        for (const p of getAllProviders()) {
            try {
                const needsSync = await shouldSyncGtfs(p.id);
                if (!needsSync) {
                    logger.info("%s: GTFS data is fresh, skipping", p.id);
                    continue;
                }
                if (p.id === "bizkaibus") {
                    await syncAll();
                    // Bizkaibus is realtime/TQW for stop times, but its GTFS feed
                    // (ctb-gtfs.s3) is what powers the per-stop timetable — build it.
                    await p.syncStops();
                } else {
                    await p.syncLines();
                    await p.syncStops();
                }
                await recordSync(p.id, "gtfs", "success");
            } catch (e: any) {
                logger.error(e, "%s: GTFS sync failed", p.id);
                await recordSync(p.id, "gtfs", "error", e?.message);
            }
        }
        if (shouldManageOtpData()) {
            try {
                await syncOtpFeedsAndMaybeRebuild();
            } catch (e) {
                logger.error(e, "OTP feed sync failed");
            }
        }
        fullSyncTimer = setTimeout(runFullSync, FULL_SYNC_INTERVAL);
    };

    const runVehicleSync = async () => {
        if (getActiveConnectionCount() === 0) {
            logger.info("cron: no active connections, skipping vehicle sync");
        } else {
            try { await syncVehiclePositions(); } catch (e) { logger.error(e, "Vehicle sync failed"); }
            for (const p of getAllProviders()) {
                if (p.id === "bizkaibus") continue;
                try {
                    await p.syncVehiclePositions();
                    await recordSync(p.id, "vehicles", "success");
                } catch (e: any) {
                    logger.error(e, "%s: vehicle positions sync failed", p.id);
                    await recordSync(p.id, "vehicles", "error", e?.message);
                }
            }
        }
        vehicleTimer = setTimeout(runVehicleSync, VEHICLE_INTERVAL);
    };

    const runAlertsSync = async () => {
        if (getActiveConnectionCount() === 0) {
            logger.info("cron: no active connections, skipping alerts/trips sync");
        } else {
            try {
                await Promise.all([
                    syncAlerts().catch((e) => logger.error(e, "Alerts sync failed")),
                    syncTripUpdates().catch((e) => logger.error(e, "Trip updates sync failed")),
                ]);
                for (const p of getAllProviders()) {
                    if (p.id === "bizkaibus") continue;
                    try {
                        await p.syncAlerts();
                        await recordSync(p.id, "alerts", "success");
                    } catch (e: any) {
                        logger.error(e, "%s: alerts sync failed", p.id);
                        await recordSync(p.id, "alerts", "error", e?.message);
                    }
                    try {
                        await p.syncTripUpdates();
                        await recordSync(p.id, "trips", "success");
                    } catch (e: any) {
                        logger.error(e, "%s: trip updates sync failed", p.id);
                        await recordSync(p.id, "trips", "error", e?.message);
                    }
                }
            } catch (e) {}
        }
        alertsTimer = setTimeout(runAlertsSync, ALERTS_INTERVAL);
    };

    const runStopTimesSync = async () => {
        try { await refreshPopularStops(); } catch (e) { logger.error(e, "Stop times sync failed"); }
        stopTimesTimer = setTimeout(runStopTimesSync, STOP_TIMES_INTERVAL);
    };

    const runPushCheck = async () => {
        try { await checkArrivalAlerts(); } catch (e) { logger.error(e, "Push arrival alerts check failed"); }
        pushTimer = setTimeout(runPushCheck, STOP_TIMES_INTERVAL);
    };

    // Trigger initial runs (these will schedule their next runs recursively when done)
    runFullSync();
    runVehicleSync();
    runAlertsSync();
    runStopTimesSync();
    runPushCheck();
}

export function stopCronJobs() {
    if (fullSyncTimer) clearTimeout(fullSyncTimer);
    if (vehicleTimer) clearTimeout(vehicleTimer);
    if (alertsTimer) clearTimeout(alertsTimer);
    if (stopTimesTimer) clearTimeout(stopTimesTimer);
    if (pushTimer) clearTimeout(pushTimer);
}
