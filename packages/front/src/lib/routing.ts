import { api } from "../app/api";
import { getAllFavoriteStops } from "../app/favorites";
import { getLineColor } from "./line-colors";

// ---- Modelo de datos (mismo esquema que el diseño de Lovable) ----

export type Place = {
    id: string;
    name: string;
    detail: string;
    lat: number;
    lon: number;
    kind: "current" | "favorite" | "recent" | "poi" | "stop";
};

export type WalkLeg = {
    kind: "walk";
    minutes: number;
    meters: number;
    to: string;
    instruction: string;
    geometry: [number, number][] | null;
};

export type RideLeg = {
    kind: "ride";
    code: string;
    company: string;
    color: string;
    headsign: string;
    boardStop: string;
    boardTime: string;
    alightStop: string;
    alightTime: string;
    minutes: number;
    departsInMin: number;
    intermediateStops: { name: string; time: string }[];
    geometry: [number, number][] | null;
};

export type WaitLeg = {
    kind: "wait";
    minutes: number;
    at: string;
};

export type Leg = WalkLeg | RideLeg | WaitLeg;

export type RoutePlan = {
    id: string;
    label: string;
    totalMinutes: number;
    departTime: string;
    arriveTime: string;
    walkMinutes: number;
    transfers: number;
    reliability: "alta" | "media" | "baja";
    co2Grams: number;
    price: string;
    legs: Leg[];
};

// ---- Tipos de la API de OTP ----

export interface OtpLeg {
    transitLeg: boolean;
    mode: string;
    duration: number;
    distance: number;
    headsign?: string;
    route?: { gtfsId: string; shortName?: string; longName?: string; mode?: string };
    from: {
        name?: string;
        lat: number;
        lon: number;
        stop?: { gtfsId: string; code: string; name: string };
        departure?: { scheduledTime?: string };
    };
    to: {
        name?: string;
        lat: number;
        lon: number;
        stop?: { gtfsId: string; code: string; name: string };
        arrival?: { scheduledTime?: string };
    };
    legGeometry?: { points?: string; length?: number };
    stopCalls?: Array<{
        stopLocation: { gtfsId: string; code: string; name: string };
        schedule?: { time?: { arrival?: string; departure?: string } };
    }>;
}

export interface OtpItinerary {
    start: string;
    end: string;
    duration: number;
    numberOfTransfers: number;
    waitingTime: number;
    walkDistance: number;
    legs: OtpLeg[];
}

export interface PlanRequest {
    fromLat: number;
    fromLon: number;
    toLat: number;
    toLon: number;
}

// ---- Helpers ----

function fmtTime(iso?: string): string {
    if (!iso) return "--:--";
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const FEED_LABELS: Record<string, string> = {
    bizkaibus: "Bizkaibus",
    bilbobus: "Bilbobus",
    metro: "Metro Bilbao",
    kbus: "Kbus",
    euskotren: "Euskotren",
    renfe: "Renfe Cercanías",
};

const FEED_PRICES: Record<string, string> = {
    bizkaibus: "1,35 €",
    bilbobus: "1,35 €",
    metro: "1,80 €",
    euskotren: "1,80 €",
};

function feedId(leg: OtpLeg): string {
    return leg.route?.gtfsId?.split(":")[0] ?? "";
}

function rideCode(leg: OtpLeg): string {
    return leg.route?.shortName || leg.route?.gtfsId?.split(":")[1] || leg.route?.gtfsId || "Línea";
}

function instructionFor(leg: OtpLeg): string {
    const first = leg.steps?.[0];
    if (first && first.streetName) {
        const dir = first.relativeDirection || first.absoluteDirection || "";
        return `Camina ${dir ? "hacia el " + dir.toLowerCase() + " por" : "por"} ${first.streetName}`;
    }
    return `Camina hasta ${leg.to?.stop?.name || leg.to?.name || "el destino"}`;
}

// ---- Mapeo OTP → modelo de UI ----

function mapWalkLeg(leg: OtpLeg): WalkLeg {
    return {
        kind: "walk",
        minutes: Math.max(1, Math.round(leg.duration / 60)),
        meters: Math.round(leg.distance),
        to: leg.to?.stop?.name || leg.to?.name || "Destino",
        instruction: instructionFor(leg),
        geometry: leg.legGeometry?.points ? decode(leg.legGeometry.points) : null,
    };
}

function toSecsOfDay(t: string): number {
    const [h, m] = t.split(":").map(Number);
    return (h || 0) * 3600 + (m || 0) * 60;
}

function mapRideLeg(leg: OtpLeg): RideLeg {
    const feed = feedId(leg);
    const code = rideCode(leg);
    const stopCalls = leg.stopCalls || [];
    const intermediate = stopCalls
        .slice(1, Math.max(1, stopCalls.length - 1))
        .map((s) => ({
            name: s.stopLocation?.name || "",
            time: fmtTime(s.schedule?.time?.departure || s.schedule?.time?.arrival),
        }))
        .filter((s) => s.name);
    const boardTime = fmtTime(leg.from?.departure?.scheduledTime);
    const nowSecs = new Date().getHours() * 3600 + new Date().getMinutes() * 60;
    const departsInMin = boardTime === "--:--" ? 0 : Math.max(0, Math.round((toSecsOfDay(boardTime) - nowSecs) / 60));
    return {
        kind: "ride",
        code,
        company: FEED_LABELS[feed] || "Transporte",
        color: getLineColor(code),
        headsign: leg.headsign || leg.route?.longName || leg.to?.stop?.name || leg.to?.name || "",
        boardStop: leg.from?.stop?.name || leg.from?.name || "",
        boardTime,
        alightStop: leg.to?.stop?.name || leg.to?.name || "",
        alightTime: fmtTime(leg.to?.arrival?.scheduledTime),
        minutes: Math.max(1, Math.round(leg.duration / 60)),
        departsInMin,
        intermediateStops: intermediate,
        geometry: leg.legGeometry?.points ? decode(leg.legGeometry.points) : null,
    };
}

function legToUi(leg: OtpLeg): WalkLeg | RideLeg | null {
    const isWalk = leg.mode === "WALK" || !leg.transitLeg;
    if (isWalk) return mapWalkLeg(leg);
    if (leg.mode === "TRANSIT" || leg.route) return mapRideLeg(leg);
    return null;
}

// Esperas entre tramos (transbordos) a partir del hueco entre llegada y salida.
function synthesizeWaits(legs: (WalkLeg | RideLeg | null)[]): Leg[] {
    const result: Leg[] = [];
    const real = legs.filter((l): l is WalkLeg | RideLeg => l !== null);
    for (let i = 0; i < real.length; i++) {
        const leg = real[i];
        result.push(leg);
        const next = real[i + 1];
        if (!next) continue;
        const endTime = (leg as RideLeg).alightTime;
        const nextTime = (next as RideLeg).boardTime;
        if (!endTime || !nextTime || endTime === "--:--" || nextTime === "--:--") continue;
        // Comparar horas HH:MM del mismo día (las rutas OTP son intra-día).
        const toSecs = (t: string) => {
            const [h, m] = t.split(":").map(Number);
            return h * 3600 + m * 60;
        };
        const gapMin = Math.round((toSecs(nextTime) - toSecs(endTime)) / 60);
        if (gapMin >= 2) {
            const at = (leg as RideLeg).alightStop || leg.to || "la parada";
            result.push({ kind: "wait", minutes: gapMin, at });
        }
    }
    return result;
}

function priceFor(itinerary: OtpItinerary): string {
    for (const leg of itinerary.legs) {
        if (leg.transitLeg) {
            const price = FEED_PRICES[feedId(leg)];
            if (price) return price;
        }
    }
    return "—";
}

function co2For(itinerary: OtpItinerary): number {
    const rideKm = itinerary.legs
        .filter((l) => l.transitLeg)
        .reduce((acc, l) => acc + (l.distance || 0), 0) / 1000;
    return Math.max(10, Math.round(rideKm * 68));
}

const PLAN_LABELS = ["La más rápida", "Menos caminata", "Alternativa"];

export function mapItineraryToPlan(itinerary: OtpItinerary, idx: number, id: string): RoutePlan {
    const legs = synthesizeWaits(itinerary.legs.map(legToUi));
    const walkMinutes = itinerary.legs
        .filter((l) => l.mode === "WALK" || !l.transitLeg)
        .reduce((acc, l) => acc + l.duration, 0) / 60;
    const transfers = itinerary.numberOfTransfers;
    return {
        id,
        label: PLAN_LABELS[idx] || `Opción ${idx + 1}`,
        totalMinutes: Math.max(1, Math.round(itinerary.duration / 60)),
        departTime: fmtTime(itinerary.start),
        arriveTime: fmtTime(itinerary.end),
        walkMinutes: Math.max(1, Math.round(walkMinutes)),
        transfers,
        reliability: transfers === 0 ? "alta" : "media",
        co2Grams: co2For(itinerary),
        price: priceFor(itinerary),
        legs,
    };
}

// ---- API ----

export async function planTrip(req: PlanRequest): Promise<RoutePlan[]> {
    const q = [
        `fromLat=${req.fromLat}`, `fromLon=${req.fromLon}`,
        `toLat=${req.toLat}`, `toLon=${req.toLon}`,
        `numItineraries=4`,
    ].join("&");
    const res = await api<{ itineraries?: OtpItinerary[] }>(`/api/plan?${q}`);
    if (!res?.itineraries?.length) return [];
    return res.itineraries
        .map((it, i) => mapItineraryToPlan(it, i, String(i)))
        .sort((a, b) => a.totalMinutes - b.totalMinutes);
}

export async function searchPlaces(q: string): Promise<Place[]> {
    const [geo, stops] = await Promise.all([
        api<{ data?: Array<{ name: string; city?: string; lat: number; lon: number }> }>(`/api/geocode?q=${encodeURIComponent(q)}&limit=6`),
        api<Array<{ code: string; name: string; customName?: string; latitude?: string; longitude?: string; customLatitude?: string; customLongitude?: string }>>(`/api/stops?search=${encodeURIComponent(q)}&limit=6`),
    ]);
    const places: Place[] = [];
    for (const s of stops ?? []) {
        const lat = s.customLatitude ?? s.latitude;
        const lon = s.customLongitude ?? s.longitude;
        if (!lat || !lon) continue;
        places.push({
            id: `stop-${s.code}`,
            name: s.customName || s.name,
            detail: `Parada · ${s.code}`,
            lat: parseFloat(lat),
            lon: parseFloat(lon),
            kind: "stop",
        });
    }
    for (const g of geo?.data ?? []) {
        places.push({
            id: `poi-${places.length}`,
            name: g.name,
            detail: g.city || "",
            lat: g.lat,
            lon: g.lon,
            kind: "poi",
        });
    }
    return places;
}

export async function getSavedPlaces(): Promise<Place[]> {
    const stops = await getAllFavoriteStops().catch(() => []);
    return stops.map((s) => ({
        id: `fav-${s.code}`,
        name: s.name,
        detail: `Parada · ${s.code}`,
        lat: s.latitude ?? 0,
        lon: s.longitude ?? 0,
        kind: "favorite" as const,
    }));
}

const RECENT_KEY = "bus.eus-recent-places";

export function getRecentPlaces(): Place[] {
    try {
        const raw = localStorage.getItem(RECENT_KEY);
        if (!raw) return [];
        return JSON.parse(raw) as Place[];
    } catch {
        return [];
    }
}

export function addRecentPlace(p: Place): void {
    const list = getRecentPlaces().filter((x) => x.id !== p.id);
    list.unshift(p);
    try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6)));
    } catch {}
}

export const SUGGESTED_PLACES: Place[] = [
    { id: "moyua", name: "Plaza Moyua", detail: "Bilbao · Abando", lat: 43.2607, lon: -2.9347, kind: "poi" },
    { id: "termibus", name: "Bilbao Termibus", detail: "Gurtubay Kalea 1", lat: 43.2599, lon: -2.9291, kind: "poi" },
    { id: "guggenheim", name: "Museo Guggenheim", detail: "Abandoibarra Etorbidea 2", lat: 43.2684, lon: -2.9341, kind: "poi" },
    { id: "sanignazio", name: "San Ignazio Metro", detail: "Bilbao · Deusto", lat: 43.2836, lon: -2.9461, kind: "stop" },
    { id: "casco", name: "Casco Viejo", detail: "Bilbao · Ibaiondo", lat: 43.2564, lon: -2.9228, kind: "poi" },
    { id: "leioa", name: "Campus de Leioa (UPV/EHU)", detail: "Barrio Sarriena", lat: 43.3329, lon: -2.969, kind: "poi" },
];

export function decode(encoded: string): [number, number][] {
    const coords: [number, number][] = [];
    let index = 0;
    let lat = 0;
    let lon = 0;
    const len = encoded.length;
    while (index < len) {
        let result = 0;
        let shift = 0;
        let byte: number;
        do {
            byte = encoded.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lat += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
        result = 0;
        shift = 0;
        do {
            byte = encoded.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lon += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
        coords.push([lon / 1e5, lat / 1e5]);
    }
    return coords;
}
