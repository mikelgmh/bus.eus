export type DayType = "laborables" | "sabado" | "domingo";

export const DAY_TYPES: DayType[] = ["laborables", "sabado", "domingo"];

export type Timetable = Map<string, Map<string, Record<DayType, number[]>>>;

type CalendarRow = {
    service_id: string;
    monday: string;
    tuesday: string;
    wednesday: string;
    thursday: string;
    friday: string;
    saturday: string;
    sunday: string;
};

type CalendarDateRow = {
    service_id: string;
    date: string; // YYYYMMDD
    exception_type: string;
};

function weekdayOfDate(date: string): number {
    // date format YYYYMMDD
    if (!/^\d{8}$/.test(date)) return -1;
    const y = parseInt(date.slice(0, 4), 10);
    const m = parseInt(date.slice(4, 6), 10) - 1;
    const d = parseInt(date.slice(6, 8), 10);
    const dt = new Date(y, m, d);
    return dt.getDay(); // 0=Sun … 6=Sat
}

/**
 * Classifies every GTFS service into day types.
 *
 * Weekly calendars are used directly (some feeds split weekdays into several
 * services, so "laborables" means at least one Mon–Fri day). Exception-based
 * feeds (Bilbobus/Bizkaibus: calendar.txt all zeros) fall back to the
 * calendar_dates added dates, classifying by the weekday each date falls on.
 */
export function computeServiceDayTypes(
    calendarRows: CalendarRow[],
    calendarDateRows: CalendarDateRow[] = [],
): Map<string, Set<DayType>> {
    const map = new Map<string, Set<DayType>>();
    for (const row of calendarRows) {
        const days = new Set<DayType>();
        const anyWeekday =
            row.monday === "1" ||
            row.tuesday === "1" ||
            row.wednesday === "1" ||
            row.thursday === "1" ||
            row.friday === "1";
        if (anyWeekday) days.add("laborables");
        if (row.saturday === "1") days.add("sabado");
        if (row.sunday === "1") days.add("domingo");
        map.set(row.service_id, days);
    }
    for (const d of calendarDateRows) {
        if (String(d.exception_type) !== "1") continue;
        const dow = weekdayOfDate(d.date);
        if (dow < 0) continue;
        const dayType: DayType = dow === 0 ? "domingo" : dow === 6 ? "sabado" : "laborables";
        let days = map.get(d.service_id);
        if (!days) { days = new Set(); map.set(d.service_id, days); }
        days.add(dayType);
    }
    for (const [sid, days] of map) if (days.size === 0) map.delete(sid);
    return map;
}

export function parseTimetableCsv(
    text: string,
): Array<Record<string, string>> {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(",").map((h) => h.trim());
    return lines.slice(1).map((line) => {
        const vals = line.split(",");
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
        return obj;
    });
}

export function parseArrivalSeconds(arrivalTime: string): number | null {
    const parts = (arrivalTime || "").split(":");
    if (parts.length < 2) return null;
    let secs = parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + (parseInt(parts[2]) || 0);
    if (!isFinite(secs)) return null;
    if (secs >= 86400) secs -= 86400;
    return secs;
}

/**
 * Builds the full per-stop timetable from GTFS trips + stop_times + calendar.
 * `resolveStop` maps a GTFS stop_id to the app stop code (null → skip), and
 * `resolveLine` maps a GTFS route_id to the app line code (null → skip).
 */
export function buildTimetable(params: {
    trips: Array<{ trip_id: string; service_id: string; route_id: string }>;
    stopTimes: Array<{ trip_id: string; stop_id: string; arrival_time: string }>;
    serviceDayTypes: Map<string, Set<DayType>>;
    resolveStop: (stopId: string) => string | null;
    resolveLine: (routeId: string) => string | null;
}): Timetable {
    const { trips, stopTimes, serviceDayTypes, resolveStop, resolveLine } = params;
    const tripService = new Map<string, { service_id: string; route_id: string }>();
    for (const t of trips) {
        tripService.set(t.trip_id, { service_id: t.service_id, route_id: t.route_id });
    }

    const table: Timetable = new Map();
    for (const st of stopTimes) {
        const info = tripService.get(st.trip_id);
        if (!info) continue;
        const stopCode = resolveStop(st.stop_id);
        const lineCode = resolveLine(info.route_id);
        if (!stopCode || !lineCode) continue;
        const secs = parseArrivalSeconds(st.arrival_time);
        if (secs == null) continue;
        const dayTypes = serviceDayTypes.get(info.service_id);
        if (!dayTypes || dayTypes.size === 0) continue;

        if (!table.has(stopCode)) table.set(stopCode, new Map());
        const lineMap = table.get(stopCode)!;
        if (!lineMap.has(lineCode)) {
            lineMap.set(lineCode, { laborables: [], sabado: [], domingo: [] });
        }
        const byDay = lineMap.get(lineCode)!;
        for (const day of dayTypes) byDay[day].push(secs);
    }

    for (const lineMap of table.values()) {
        for (const byDay of lineMap.values()) {
            for (const day of DAY_TYPES) {
                byDay[day].sort((a, b) => a - b);
                // A stop can be served by several route variants of the same line
                // at the same minute — show each departure time only once.
                byDay[day] = byDay[day].filter((v, i, arr) => i === 0 || v !== arr[i - 1]);
            }
        }
    }
    return table;
}

export function formatSeconds(secs: number): string {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
