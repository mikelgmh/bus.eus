const MAX_LOGS = 200;
const logs: Array<{ level: string; message: string; timestamp: string; data?: unknown }> = [];

export function pushLog(level: string, message: string, data?: unknown) {
    logs.push({ level, message, timestamp: new Date().toISOString(), data });
    if (logs.length > MAX_LOGS) logs.shift();
}

export function getRecentLogs(count = 50) {
    return logs.slice(-count);
}

// Intercept pino logs
import { logger } from "./logger";
const origWarn = logger.warn.bind(logger);
const origError = logger.error.bind(logger);

logger.warn = ((...args: any[]) => {
    pushLog("warn", typeof args[0] === "string" ? args[0] : JSON.stringify(args[0]), args[1]);
    origWarn(...args);
}) as typeof logger.warn;

logger.error = ((...args: any[]) => {
    pushLog("error", typeof args[0] === "string" ? args[0] : args[0]?.message || JSON.stringify(args[0]), args[1]);
    origError(...args);
}) as typeof logger.error;
