import { describe, it, expect } from "bun:test";
import {
    computeServiceDayTypes,
    buildTimetable,
    parseArrivalSeconds,
    formatSeconds,
    parseTimetableCsv,
} from "../../services/timetable";

function calRow(sid: string, days: string): Record<string, string> {
    // days: "MTWTFSS" booleans (1/0)
    return {
        service_id: sid,
        monday: days[0] ?? "0",
        tuesday: days[1] ?? "0",
        wednesday: days[2] ?? "0",
        thursday: days[3] ?? "0",
        friday: days[4] ?? "0",
        saturday: days[5] ?? "0",
        sunday: days[6] ?? "0",
    };
}

describe("computeServiceDayTypes", () => {
    it("classifies a full Mon-Fri service as laborables", () => {
        const map = computeServiceDayTypes([calRow("S1", "1111100")]);
        expect(map.get("S1")).toEqual(new Set(["laborables"]));
    });

    it("classifies weekend services as sabado + domingo", () => {
        const map = computeServiceDayTypes([calRow("S2", "0000011")]);
        expect(map.get("S2")).toEqual(new Set(["sabado", "domingo"]));
    });

    it("classifies a Saturday-only service as sabado", () => {
        const map = computeServiceDayTypes([calRow("S3", "0000010")]);
        expect(map.get("S3")).toEqual(new Set(["sabado"]));
    });

    it("classifies a Sunday-only service as domingo", () => {
        const map = computeServiceDayTypes([calRow("S4", "0000001")]);
        expect(map.get("S4")).toEqual(new Set(["domingo"]));
    });

    it("handles feeds that split weekdays (Bilbobus Mon-Thu + Fri) as laborables", () => {
        // Mon-Thu only
        const monThu = computeServiceDayTypes([calRow("S5", "1111000")]);
        expect(monThu.get("S5")).toEqual(new Set(["laborables"]));
        // Friday only
        const fri = computeServiceDayTypes([calRow("S6", "0000100")]);
        expect(fri.get("S6")).toEqual(new Set(["laborables"]));
    });

    it("classifies an all-week service into all three day types", () => {
        const map = computeServiceDayTypes([calRow("S7", "1111111")]);
        expect(map.get("S7")).toEqual(new Set(["laborables", "sabado", "domingo"]));
    });

    it("ignores services with no active day", () => {
        const map = computeServiceDayTypes([calRow("S8", "0000000")]);
        expect(map.size).toBe(0);
    });

    it("infers day types from calendar_dates for exception-based feeds (Bizkaibus)", () => {
        // All-zero weekly calendar + added dates → classify by weekday of each date
        const calendar = [calRow("OP40FSEPT", "0000000")];
        const dates = [
            { service_id: "OP40FSEPT", date: "20260803", exception_type: "1" }, // Monday
            { service_id: "OP40FSEPT", date: "20260808", exception_type: "1" }, // Saturday
            { service_id: "OP40FSEPT", date: "20260809", exception_type: "1" }, // Sunday
        ];
        const map = computeServiceDayTypes(calendar, dates);
        expect(map.get("OP40FSEPT")).toEqual(new Set(["laborables", "sabado", "domingo"]));
    });

    it("merges weekly days with calendar_dates additions", () => {
        const calendar = [calRow("S9", "1111100")]; // Mon-Fri
        const dates = [{ service_id: "S9", date: "20260808", exception_type: "1" }]; // Saturday add
        const map = computeServiceDayTypes(calendar, dates);
        expect(map.get("S9")).toEqual(new Set(["laborables", "sabado"]));
    });
});

describe("parseArrivalSeconds / formatSeconds", () => {
    it("parses HH:MM:SS into seconds of day", () => {
        expect(parseArrivalSeconds("07:09:00")).toBe(7 * 3600 + 9 * 60);
        expect(parseArrivalSeconds("00:05")).toBe(300);
    });

    it("wraps times past midnight (GTFS 24:xx)", () => {
        expect(parseArrivalSeconds("24:10:00")).toBe(10 * 60);
    });

    it("returns null for malformed input", () => {
        expect(parseArrivalSeconds("")).toBeNull();
        expect(parseArrivalSeconds("abc")).toBeNull();
    });

    it("formats seconds as HH:MM", () => {
        expect(formatSeconds(7 * 3600 + 9 * 60)).toBe("07:09");
        expect(formatSeconds(0)).toBe("00:00");
        expect(formatSeconds(22 * 3600 + 50 * 60)).toBe("22:50");
    });
});

describe("buildTimetable", () => {
    const serviceDayTypes = new Map<string, Set<string>>();
    serviceDayTypes.set("W", new Set(["laborables"]));
    serviceDayTypes.set("S", new Set(["sabado", "domingo"]));

    const trips = [
        { trip_id: "t1", service_id: "W", route_id: "R1" },
        { trip_id: "t2", service_id: "S", route_id: "R1" },
        { trip_id: "t3", service_id: "W", route_id: "R2" },
    ];
    const stopTimes = [
        { trip_id: "t1", stop_id: "stopA", arrival_time: "07:00:00" },
        { trip_id: "t1", stop_id: "stopA", arrival_time: "07:30:00" },
        { trip_id: "t2", stop_id: "stopA", arrival_time: "08:00:00" },
        { trip_id: "t3", stop_id: "stopB", arrival_time: "09:00:00" },
    ];
    const resolveStop = (s: string) => (s === "stopA" ? "A1" : s === "stopB" ? "B1" : null);
    const resolveLine = (r: string) => (r === "R1" ? "L1" : r === "R2" ? "L2" : null);

    it("builds per-stop, per-line, per-day-type sorted times", () => {
        const tt = buildTimetable({ trips, stopTimes, serviceDayTypes, resolveStop, resolveLine });
        const a1 = tt.get("A1")!;
        expect(a1.get("L1")!.laborables).toEqual([7 * 3600, 7 * 3600 + 30 * 60]);
        expect(a1.get("L1")!.sabado).toEqual([8 * 3600]);
        expect(a1.get("L1")!.domingo).toEqual([8 * 3600]);
        expect(a1.has("L2")).toBe(false); // L2 does not serve stopA
        const b1 = tt.get("B1")!;
        expect(b1.get("L2")!.laborables).toEqual([9 * 3600]);
    });

    it("skips stop_times that fail the resolvers or have no day type", () => {
        const noDay = new Map<string, Set<string>>();
        const tt = buildTimetable({ trips, stopTimes, serviceDayTypes: noDay, resolveStop, resolveLine });
        expect(tt.size).toBe(0);
    });
});

describe("parseTimetableCsv", () => {
    it("parses a CSV with headers", () => {
        const rows = parseTimetableCsv("a,b\n1,2\n3,4\n");
        expect(rows).toEqual([{ a: "1", b: "2" }, { a: "3", b: "4" }]);
    });

    it("returns [] for header-only or empty input", () => {
        expect(parseTimetableCsv("a,b\n")).toEqual([]);
        expect(parseTimetableCsv("")).toEqual([]);
    });
});
