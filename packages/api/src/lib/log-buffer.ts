const MAX_LOGS = 200;
const logs: Array<{ level: string; message: string; timestamp: string; data?: unknown }> = [];

function formatMsg(fmt: string, ...args: any[]): string {
    let i = 0;
    return fmt.replace(/%[sdifoO]/g, () => {
        const val = args[i++];
        return val !== undefined ? String(val) : "%[missing]";
    });
}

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
    const msg = typeof args[0] === "string" ? formatMsg(args[0], ...args.slice(1)) : JSON.stringify(args[0]);
    pushLog("warn", msg, args.length > 1 ? args[1] : undefined);
    origWarn(...args);
}) as typeof logger.warn;

logger.error = ((...args: any[]) => {
    const msg = typeof args[0] === "string" ? formatMsg(args[0], ...args.slice(1)) : (args[0]?.message || JSON.stringify(args[0]));
    pushLog("error", msg, args.length > 1 ? args[1] : undefined);
    origError(...args);
}) as typeof logger.error;
