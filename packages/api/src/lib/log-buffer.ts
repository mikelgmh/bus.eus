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

function extractLogMessage(args: any[]): { message: string; data?: unknown } {
    if (typeof args[0] === "string") {
        return { message: formatMsg(args[0], ...args.slice(1)), data: args.length > 1 ? args[1] : undefined };
    }
    if (typeof args[1] === "string") {
        return { message: formatMsg(args[1], ...args.slice(2)), data: args[0] };
    }
    if (args[0] instanceof Error) {
        return { message: args[0].message || String(args[0]), data: args[0] };
    }
    return { message: JSON.stringify(args[0]), data: args[0] };
}

// Intercept pino logs
import { logger } from "./logger";
const origInfo = logger.info.bind(logger);
const origWarn = logger.warn.bind(logger);
const origError = logger.error.bind(logger);

logger.info = ((...args: any[]) => {
    const { message, data } = extractLogMessage(args);
    pushLog("info", message, data);
    origInfo(...args);
}) as typeof logger.info;

logger.warn = ((...args: any[]) => {
    const { message, data } = extractLogMessage(args);
    pushLog("warn", message, data);
    origWarn(...args);
}) as typeof logger.warn;

logger.error = ((...args: any[]) => {
    const { message, data } = extractLogMessage(args);
    pushLog("error", message, data);
    origError(...args);
}) as typeof logger.error;
