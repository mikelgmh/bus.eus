import { XMLParser } from "fast-xml-parser";
import AdmZip from "adm-zip";
import { writeFileSync, existsSync, mkdirSync, readFileSync, rmSync, readdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { logger } from "../lib/logger";

const NETEX_URL = "https://ctb-netex.s3.eu-south-2.amazonaws.com/bizkaibus.zip";
const DATA_DIR = join(import.meta.dir, "..", "data");
const LINES_DIR = join(DATA_DIR, "lines");
const FETCH_TIMEOUT = 120_000;

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
    isArray: (name: string) =>
        ["JourneyPattern", "StopPointInJourneyPattern", "PassengerStopAssignment",
         "ScheduledStopPoint", "RoutePoint", "Route", "Line"].includes(name),
});

interface StopInfo {
    stopCode: string;
    stopName: string;
    latitude: number;
    longitude: number;
}

interface JourneyStop {
    stopCode: string;
    order: number;
}

export async function downloadAndProcessNetex() {
    logger.info("Downloading NeTEx data...");
    try {
        const res = await fetch(NETEX_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
        if (!res.ok) { logger.error("NeTEx download failed: %d", res.status); return; }
        const buffer = await res.arrayBuffer();
        const zipBytes = new Uint8Array(buffer);
        const zipDir = join(tmpdir(), "bizkaibus-netex-sync");
        if (existsSync(zipDir)) rmSync(zipDir, { recursive: true, force: true });
        mkdirSync(zipDir, { recursive: true });
        const zipPath = join(zipDir, "bizkaibus.zip");
        writeFileSync(zipPath, Buffer.from(zipBytes));
        const zip = new AdmZip(zipPath);
        zip.extractAllTo(zipDir, true);
        logger.info("NeTEx extracted successfully");

        const stopsFile = join(zipDir, "stops.xml");
        const stopsMap = await parseStops(stopsFile);
        logger.info({ count: Object.keys(stopsMap).length }, "Parsed stops");

        const lineFiles = readdirSync(zipDir).filter((f) => f.startsWith("line-") && f.endsWith(".xml"));
        logger.info({ count: lineFiles.length }, "Processing line files...");

        for (const file of lineFiles) {
            const lineNum = file.match(/line-(\d+)\.xml$/)?.[1];
            if (!lineNum) continue;
            const lineCode = `A${lineNum.padStart(4, "0")}`;
            const existingFile = join(LINES_DIR, `${lineCode}.json`);
            if (!existsSync(existingFile)) continue;
            const existingData = JSON.parse(readFileSync(existingFile, "utf8"));
            const journeyStops = await parseLineJourney(file, stopsMap);
            if (journeyStops.paradasIda.length || journeyStops.paradasVuelta.length) {
                const merged = {
                    ...existingData,
                    journeyPatterns: journeyStops,
                };
                writeFileSync(existingFile, JSON.stringify(merged, null, 2));
            }
        }
        logger.info("NeTEx sync complete");
        rmSync(zipDir, { recursive: true, force: true });
    } catch (e) {
        logger.error(e, "NeTEx error");
    }
}

async function parseStops(filePath: string): Promise<Map<string, StopInfo>> {
    const text = readFileSync(filePath, "utf8");
    const data = parser.parse(text);
    const stopPlaces = findArray(data, "PublicationDelivery", "dataObjects", "SiteFrame", "stopPlaces", "StopPlace");
    const map = new Map<string, StopInfo>();
    for (const sp of stopPlaces) {
        const id = sp["@_id"] ?? "";
        const name = sp["Name"]?.["#text"] ?? sp["Name"] ?? "";
        const loc = sp["Centroid"]?.["Location"];
        if (loc) {
            const lat = parseFloat(loc["Latitude"] ?? "0");
            const lon = parseFloat(loc["Longitude"] ?? "0");
            map.set(id, { stopCode: id, stopName: name, latitude: lat, longitude: lon });
        }
    }
    return map;
}

async function parseLineJourney(filePath: string, stopsMap: Map<string, StopInfo>) {
    const text = readFileSync(filePath, "utf8");
    const data = parser.parse(text);

    const sspList = findArray(data, "PublicationDelivery", "dataObjects", "CompositeFrame", "frames", "ServiceFrame", "scheduledStopPoints", "ScheduledStopPoint");
    const sspCoords = new Map<string, { lat: number; lon: number }>();
    for (const ssp of sspList) {
        const id = ssp["@_id"] ?? "";
        const loc = ssp["Location"];
        if (loc) {
            sspCoords.set(id, {
                lat: parseFloat(loc["Latitude"] ?? "0"),
                lon: parseFloat(loc["Longitude"] ?? "0"),
            });
        }
    }

    const assignments = findArray(data, "PublicationDelivery", "dataObjects", "CompositeFrame", "frames", "ServiceFrame", "stopAssignments", "PassengerStopAssignment");
    const sspToStop = new Map<string, string>();
    for (const a of assignments) {
        const sspRef = a["ScheduledStopPointRef"]?.["@_ref"] ?? "";
        const stopRef = a["StopPlaceRef"]?.["#text"] ?? a["StopPlaceRef"] ?? "";
        if (sspRef && stopRef) sspToStop.set(sspRef, stopRef);
    }

    const patterns = findArray(data, "PublicationDelivery", "dataObjects", "CompositeFrame", "frames", "ServiceFrame", "journeyPatterns", "JourneyPattern");

    const paradasIda: JourneyStop[] = [];
    const paradasVuelta: JourneyStop[] = [];

    for (const jp of patterns) {
        const points = findArray(jp, "pointsInSequence", "StopPointInJourneyPattern");
        const dir = jp["DirectionRef"]?.["@_ref"] ?? "";
        const stops: JourneyStop[] = [];
        for (const p of points) {
            const ref = p["ScheduledStopPointRef"]?.["@_ref"] ?? "";
            const stopId = sspToStop.get(ref) || ref.split("_").pop() || ref;
            stops.push({ stopCode: stopId, order: stops.length + 1 });
        }
        if (dir.includes("inbound") || dir.includes("IDA") || dir.includes("outbound")) {
            paradasIda.push(...stops);
        } else {
            paradasVuelta.push(...stops);
        }
    }

    return {
        paradasIda: paradasIda.filter((s, i, a) => a.findIndex((x) => x.stopCode === s.stopCode) === i),
        paradasVuelta: paradasVuelta.filter((s, i, a) => a.findIndex((x) => x.stopCode === s.stopCode) === i),
    };
}

function findArray(obj: unknown, ...keys: string[]): unknown[] {
    let current = obj as Record<string, unknown> | undefined;
    for (const key of keys) {
        if (!current) return [];
        const val = current[key];
        if (Array.isArray(val)) return val;
        if (val && typeof val === "object") {
            current = val as Record<string, unknown>;
            continue;
        }
        return [];
    }
    return current ? [current] : [];
}
