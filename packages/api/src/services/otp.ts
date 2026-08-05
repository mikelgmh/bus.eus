import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync, readFileSync, renameSync, statSync, rmSync } from "fs";
import { join } from "path";
import { logger } from "../lib/logger";
import { recordSync } from "./sync";

const OTP_DATA_DIR = process.env.OTP_DATA_DIR || join(import.meta.dir, "..", "..", "..", "..", "infra", "otp", "data");
const OTP_URL = (process.env.OTP_URL || "http://localhost:8080").replace(/\/$/, "");
const PHOTON_URL = process.env.PHOTON_URL || "https://photon.komoot.io";

/**
 * En producción (despliegues separados por contenedor, p.ej. Coolify) el
 * contenedor de OTP se auto-abastece de feeds y construye su propio grafo.
 * La API no debe descargar feeds ni tocar marcadores de rebuild: se desactiva
 * con OTP_MANAGE_DATA=false.
 */
export function shouldManageOtpData(): boolean {
    return (process.env.OTP_MANAGE_DATA || "true").toLowerCase() !== "false";
}

interface OtpFeed {
    provider: string;
    url: string;
    filename: string;
}

export const OTP_FEEDS: OtpFeed[] = [
    { provider: "bizkaibus", url: "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/bizkaibus.zip", filename: "bizkaibus-gtfs.zip" },
    { provider: "bilbobus", url: "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/bilbobus.zip", filename: "bilbobus-gtfs.zip" },
    { provider: "metro", url: "https://cms.metrobilbao.eus/es/get/open_data/horarios/es", filename: "metro-gtfs.zip" },
    { provider: "kbus", url: "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/kbus.zip", filename: "kbus-gtfs.zip" },
];

export const OTP_OSM_URL = "https://download.geofabrik.de/europe/spain/pais-vasco-latest.osm.pbf";

const FEEDS_DIR = join(OTP_DATA_DIR, "feeds");

const BUILD_CONFIG = {
    osm: [{ source: "file:///var/opentripplanner/osm.pbf", timeZone: "Europe/Madrid" }],
    transitFeeds: OTP_FEEDS.map((f) => ({
        type: "gtfs",
        feedId: f.provider,
        source: `file:///var/opentripplanner/feeds/${f.filename}`,
    })),
    transitModelTimeZone: "Europe/Madrid",
    transitServiceStart: "-P3M",
    transitServiceEnd: "P18M",
    dataImportReport: true,
};

const ROUTER_CONFIG = {
    routingDefaults: {
        locale: "es",
        walkSpeed: 1.34,
        numItineraries: 3,
        transferSlack: 180,
        maxTransfers: 6,
        modes: "WALK,BUS,RAIL,TRAM,SUBWAY",
    },
    updaters: [],
};

/**
 * Writes the OTP config files into the data volume. They must live next to the
 * graph inputs because the OTP container mounts the volume over /var/opentripplanner,
 * shadowing any config baked into the image.
 */
function ensureOtpConfig() {
    writeFileSync(join(OTP_DATA_DIR, "build-config.json"), JSON.stringify(BUILD_CONFIG, null, 2));
    writeFileSync(join(OTP_DATA_DIR, "router-config.json"), JSON.stringify(ROUTER_CONFIG, null, 2));
}

function sha256(buf: Buffer): string {
    return createHash("sha256").update(buf).digest("hex");
}

function fileHash(path: string): string | null {
    try {
        return sha256(readFileSync(path));
    } catch {
        return null;
    }
}

async function downloadWithEtag(url: string, dest: string): Promise<{ status: "unchanged" | "written" | "identical" | "error"; message?: string }> {
    const etagFile = dest + ".etag";
    const prevEtag = existsSync(etagFile) ? readFileSync(etagFile, "utf-8") : null;
    const headers: Record<string, string> = {};
    if (prevEtag) headers["If-None-Match"] = prevEtag;

    try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
        if (res.status === 304) return { status: "unchanged" };
        if (!res.ok) return { status: "error", message: `HTTP ${res.status}` };
        const etag = res.headers.get("etag");
        const buf = Buffer.from(await res.arrayBuffer());
        if (fileHash(dest) === sha256(buf)) {
            if (etag) writeFileSync(etagFile, etag);
            return { status: "identical" };
        }
        const tmp = dest + ".tmp";
        writeFileSync(tmp, buf);
        renameSync(tmp, dest);
        writeFileSync(dest + ".sha256", sha256(buf));
        if (etag) writeFileSync(etagFile, etag);
        else if (existsSync(etagFile)) rmSync(etagFile);
        return { status: "written" };
    } catch (e) {
        return { status: "error", message: (e as Error).message };
    }
}

export interface OtpSyncResult {
    changed: boolean;
    osmChanged: boolean;
    feeds: Array<{ provider: string; status: string; message?: string }>;
}

/**
 * Downloads the GTFS feeds and the OSM extract into the OTP data volume.
 * Only overwrites a file when its content actually changed (keeps mtimes stable
 * so the OTP container does not rebuild the graph needlessly).
 */
export async function syncOtpFeeds(): Promise<OtpSyncResult> {
    mkdirSync(FEEDS_DIR, { recursive: true });
    ensureOtpConfig();

    const feeds: OtpSyncResult["feeds"] = [];
    let changed = false;

    for (const feed of OTP_FEEDS) {
        const result = await downloadWithEtag(feed.url, join(FEEDS_DIR, feed.filename));
        feeds.push({ provider: feed.provider, status: result.status, message: result.message });
        if (result.status === "written") changed = true;
        if (result.status === "error") logger.warn({ provider: feed.provider, message: result.message }, "otp: feed sync failed");
        else logger.info({ provider: feed.provider, status: result.status }, "otp: feed sync");
    }

    let osmChanged = false;
    const osmDest = join(OTP_DATA_DIR, "osm.pbf");
    if (!existsSync(osmDest) || statSync(osmDest).size === 0) {
        logger.info("otp: OSM extract missing, downloading...");
        const result = await downloadWithEtag(OTP_OSM_URL, osmDest);
        osmChanged = result.status === "written";
        if (result.status === "error") logger.warn({ message: result.message }, "otp: OSM download failed");
        else logger.info({ status: result.status }, "otp: OSM download");
    }

    return { changed: changed || osmChanged, osmChanged, feeds };
}

/**
 * Syncs the GTFS feeds (and OSM if missing) into the OTP data volume and, when
 * something actually changed, triggers a graph rebuild. Call after GTFS syncs.
 */
export async function syncOtpFeedsAndMaybeRebuild(): Promise<OtpSyncResult & { rebuilt: boolean }> {
    const result = await syncOtpFeeds();
    let rebuilt = false;
    if (result.changed) {
        rebuilt = await triggerOtpRebuild();
    } else {
        logger.info("otp: feeds unchanged, no rebuild needed");
    }
    return { ...result, rebuilt };
}

/**
 * Touches the rebuild marker file inside the OTP data volume. The OTP container
 * watches this file, rebuilds the transit graph and restarts the server.
 */
export async function triggerOtpRebuild(): Promise<boolean> {
    const trigger = join(OTP_DATA_DIR, ".rebuild");
    try {
        writeFileSync(trigger, new Date().toISOString());
        await recordSync("otp", "otp-rebuild", "success", "Rebuild triggered");
        logger.info({ dataDir: OTP_DATA_DIR }, "otp: rebuild triggered");
        return true;
    } catch (e) {
        const message = (e as Error).message;
        logger.error(e, "otp: failed to trigger rebuild");
        await recordSync("otp", "otp-rebuild", "error", message);
        return false;
    }
}

export interface OtpStatus {
    dataDir: string;
    otpUrl: string;
    hasOsm: boolean;
    feeds: Array<{ provider: string; exists: boolean; file: string }>;
    hasGraph: boolean;
    graphAgeMs: number | null;
    rebuilding: boolean;
    lastRebuildOk: boolean;
    lastRebuildFailed: boolean;
    reachable: boolean;
}

export function getOtpStatus(): OtpStatus {
    const graphPath = join(OTP_DATA_DIR, "graph.obj");
    const graphStat = existsSync(graphPath) ? statSync(graphPath) : null;
    return {
        dataDir: OTP_DATA_DIR,
        otpUrl: OTP_URL,
        hasOsm: existsSync(join(OTP_DATA_DIR, "osm.pbf")),
        feeds: OTP_FEEDS.map((f) => ({ provider: f.provider, exists: existsSync(join(FEEDS_DIR, f.filename)), file: join(FEEDS_DIR, f.filename) })),
        hasGraph: !!graphStat,
        graphAgeMs: graphStat ? Date.now() - graphStat.mtimeMs : null,
        rebuilding: existsSync(join(OTP_DATA_DIR, ".rebuild")),
        lastRebuildOk: existsSync(join(OTP_DATA_DIR, ".rebuild-done")),
        lastRebuildFailed: existsSync(join(OTP_DATA_DIR, ".rebuild-failed")),
        reachable: false,
    };
}

export async function isOtpReachable(): Promise<boolean> {
    try {
        const res = await fetch(`${OTP_URL}/otp/routers/default/index/graphql`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query: "query { routes { gtfsId } }" }),
            signal: AbortSignal.timeout(5_000),
        });
        return res.ok;
    } catch {
        return false;
    }
}

async function queryGraphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${OTP_URL}/otp/routers/default/index/graphql`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`OTP GraphQL error: HTTP ${res.status}`);
    const json = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
    if (json.errors?.length) throw new Error(`OTP GraphQL error: ${json.errors[0].message}`);
    if (!json.data) throw new Error("OTP GraphQL returned no data");
    return json.data;
}

export interface PlanRequest {
    fromLat: number;
    fromLon: number;
    toLat: number;
    toLon: number;
    time?: string;
    arriveBy?: boolean;
    numItineraries?: number;
    maxWalkDistance?: number;
    modes?: string[];
}

const PLAN_QUERY = `
query Plan($from: PlanLabeledLocationInput!, $to: PlanLabeledLocationInput!, $dateTime: PlanDateTimeInput!, $modes: PlanModesInput, $first: Int) {
  planConnection(
    origin: $from
    destination: $to
    dateTime: $dateTime
    modes: $modes
    first: $first
  ) {
    edges {
      node {
        start
        end
        duration
        numberOfTransfers
        waitingTime
        walkDistance
        legs {
          transitLeg
          mode
          duration
          distance
          headsign
          route {
            gtfsId
            shortName
            longName
            mode
          }
          from {
            name
            lat
            lon
            stop {
              gtfsId
              code
              name
            }
            departure {
              scheduledTime
              estimated {
                time
                delay
              }
            }
          }
          to {
            name
            lat
            lon
            stop {
              gtfsId
              code
              name
            }
            arrival {
              scheduledTime
              estimated {
                time
                delay
              }
            }
          }
          legGeometry {
            points
            length
          }
          stopCalls {
            stopLocation {
              ... on Stop {
                gtfsId
                code
                name
                lat
                lon
              }
            }
            schedule {
              time {
                ... on ArrivalDepartureTime {
                  arrival
                  departure
                }
                ... on TimeWindow {
                  start
                  end
                }
              }
            }
            realTime {
              arrival {
                time
                delay
              }
              departure {
                time
                delay
              }
            }
          }
          steps {
            distance
            relativeDirection
            absoluteDirection
            streetName
            stayOn
            area
            lat
            lon
          }
        }
      }
    }
  }
}
`;

const MODE_MAP: Record<string, string> = {
    bus: "BUS",
    rail: "RAIL",
    tram: "TRAM",
    subway: "SUBWAY",
    metro: "SUBWAY",
    ferry: "FERRY",
    coach: "COACH",
    walk: "WALK",
};

export async function planRoute(req: PlanRequest) {
    const from = { label: "Origen", location: { coordinate: { latitude: req.fromLat, longitude: req.fromLon } } };
    const to = { label: "Destino", location: { coordinate: { latitude: req.toLat, longitude: req.toLon } } };
    const dateTimeValue = req.time || new Date().toISOString();
    const arriveBy = req.arriveBy ?? false;
    const first = Math.min(Math.max(req.numItineraries || 3, 1), 6);
    const dateTime = arriveBy ? { latestArrival: dateTimeValue } : { earliestDeparture: dateTimeValue };

    // OTP revienta si `modes` es null, así que siempre enviamos un objeto
    // válido. `WALK` es un street mode (va en `direct`), nunca en transit.
    const requested = (req.modes || []).map((m) => m.toLowerCase());
    let modes: Record<string, unknown>;
    if (requested.length) {
        const filtered = requested.filter((m) => m !== "walk").map((m) => ({ mode: MODE_MAP[m] || m.toUpperCase() }));
        if (filtered.length) {
            modes = { direct: ["WALK"], transit: { transit: filtered } };
        } else {
            // Solo a pie: ruta directa WALK sin transporte.
            modes = { direct: ["WALK"] };
        }
    } else {
        modes = { direct: ["WALK"], transit: { transit: ["BUS", "RAIL", "TRAM", "SUBWAY", "FERRY"].map((m) => ({ mode: m })) } };
    }

    const variables = { from, to, dateTime, modes, first };
    const data = await queryGraphql<{ planConnection: { edges: Array<{ node: any }> } }>(PLAN_QUERY, variables);
    const itineraries = (data.planConnection.edges || []).map((e) => e.node);
    return { itineraries };
}

export interface GeocodeResult {
    id: string;
    name: string;
    type: string;
    street?: string;
    housenumber?: string;
    city?: string;
    district?: string;
    county?: string;
    state?: string;
    country: string;
    countrycode: string;
    postcode?: string;
    osmKey?: string;
    osmValue?: string;
    lat: number;
    lon: number;
}

function normalizePhotonFeature(f: any): GeocodeResult {
    const p = f?.properties || {};
    const [lon, lat] = f?.geometry?.coordinates || [0, 0];
    return {
        id: `${p.osm_type}:${p.osm_id}`,
        name: p.name || [p.street, p.housenumber].filter(Boolean).join(" ") || p.city || "",
        type: p.type || p.osm_value || "",
        street: p.street,
        housenumber: p.housenumber,
        city: p.city,
        district: p.district,
        county: p.county,
        state: p.state,
        country: p.country || "",
        countrycode: p.countrycode || "",
        postcode: p.postcode,
        osmKey: p.osm_key,
        osmValue: p.osm_value,
        lat,
        lon,
    };
}

export async function geocode(q: string, limit = 5, opts?: { lat?: number; lon?: number; radius?: number; bbox?: [number, number, number, number] }): Promise<GeocodeResult[]> {
    const url = new URL("/api/", PHOTON_URL);
    url.searchParams.set("q", q);
    url.searchParams.set("limit", String(Math.min(Math.max(limit, 1), 10)));
    url.searchParams.set("lang", "default");
    if (opts?.lat !== undefined && opts?.lon !== undefined) {
        url.searchParams.set("lat", String(opts.lat));
        url.searchParams.set("lon", String(opts.lon));
        url.searchParams.set("radius", String(opts.radius || 0.2));
    }
    if (opts?.bbox) url.searchParams.set("bbox", opts.bbox.join(","));

    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Photon error: HTTP ${res.status}`);
    const data = (await res.json()) as { features?: any[] };
    return (data.features || []).map(normalizePhotonFeature);
}

export async function reverseGeocode(lat: number, lon: number): Promise<GeocodeResult | null> {
    const url = new URL("/reverse/", PHOTON_URL);
    url.searchParams.set("lat", String(lat));
    url.searchParams.set("lon", String(lon));
    url.searchParams.set("limit", "1");

    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Photon error: HTTP ${res.status}`);
    const data = (await res.json()) as { features?: any[] };
    const f = data.features?.[0];
    return f ? normalizePhotonFeature(f) : null;
}
