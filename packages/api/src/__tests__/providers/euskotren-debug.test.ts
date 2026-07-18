import { describe, it, expect, beforeAll } from "bun:test";
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { euskotrenProvider } from "../../providers/euskotren/index";

// First sync to get the GTFS downloaded
beforeAll(async () => {
    await euskotrenProvider.syncLines();
});

function parseCsvLine(line: string, delimiter: string): string[] {
    const parts: string[] = [];
    let current = "";
    let inQuotes = false;
    for (const ch of line) {
        if (ch === '"') { inQuotes = !inQuotes; continue; }
        if (ch === delimiter && !inQuotes) { parts.push(current.trim()); current = ""; continue; }
        current += ch;
    }
    parts.push(current.trim());
    return parts;
}

function readCsv(path: string): Array<Record<string, string>> {
    if (!existsSync(path)) return [];
    const text = readFileSync(path, "utf8");
    const rows = text.split("\n").map((r) => r.trim()).filter(Boolean);
    if (rows.length < 2) return [];
    const delimiter = (rows[0].match(/;/g) || []).length >= (rows[0].match(/,/g) || []).length ? ";" : ",";
    const headers = parseCsvLine(rows[0], delimiter).map((h) => h.replace(/^"|"$/g, ""));
    return rows.slice(1).map((r) => {
        const vals = parseCsvLine(r, delimiter).map((v) => v.replace(/^"|"$/g, ""));
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
        return obj;
    });
}

describe("Euskotren CSV parsing", () => {
    const dir = join(tmpdir(), "euskotren-gtfs");

    it("GTFS files exist after syncLines", async () => {
        console.log("Checking dir:", dir);
        console.log("Dir exists:", existsSync(dir));
        if (existsSync(dir)) {
            const { readdirSync } = await import("fs"); console.log("Files:", readdirSync(dir).join(", "));
        }
        expect(existsSync(join(dir, "routes.txt"))).toBe(true);
        expect(existsSync(join(dir, "stops.txt"))).toBe(true);
        expect(existsSync(join(dir, "trips.txt"))).toBe(true);
        expect(existsSync(join(dir, "stop_times.txt"))).toBe(true);
    });

    it("stops.txt parses correctly", () => {
        const stopsData = readCsv(join(dir, "stops.txt"));
        console.log(`stops.txt rows: ${stopsData.length}`);
        if (stopsData.length > 0) {
            const first = stopsData[0];
            console.log(`First stop keys: ${Object.keys(first).join(", ")}`);
            console.log(`location_type: "${first.location_type}"`);
        }
        // Find stations
        const stations = stopsData.filter(s => s.location_type === "1");
        console.log(`Stations (loc_type=1): ${stations.length}`);
        stations.slice(0, 5).forEach(s => console.log(`  ${s.stop_id} → ${s.stop_name}`));
        expect(stations.length).toBeGreaterThan(0);
    });

    it("trips.txt parses correctly", () => {
        const tripsData = readCsv(join(dir, "trips.txt"));
        console.log(`trips.txt rows: ${tripsData.length}`);
        expect(tripsData.length).toBeGreaterThan(0);
    });

    it("stop_times.txt parses correctly", () => {
        const stopTimesData = readCsv(join(dir, "stop_times.txt"));
        console.log(`stop_times.txt rows: ${stopTimesData.length}`);
        expect(stopTimesData.length).toBeGreaterThan(0);
    });
});
