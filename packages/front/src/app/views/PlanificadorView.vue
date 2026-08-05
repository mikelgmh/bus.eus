<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import { useI18n } from "vue-i18n";
import { api } from "../api";
import { Map as MapView, MapMarker, MarkerContent, MapRoute, MapPopup } from "../../components/ui/map";
import type { Map as MapLibreMap } from "maplibre-gl";
import { getLineColor } from "../../lib/line-colors";
import { decodePolyline } from "../../lib/polyline";
import { trackEvent } from "../../lib/umami";

const { t } = useI18n();
const router = useRouter();

interface GeocodeResult {
    name: string;
    city?: string;
    lat: number;
    lon: number;
}

interface PlannerLeg {
    transitLeg: boolean;
    mode: string;
    duration: number;
    distance: number;
    headsign?: string;
    route?: { gtfsId: string; shortName?: string; longName?: string; mode?: string };
    from: { name?: string; lat: number; lon: number; departure?: { scheduledTime?: string } };
    to: { name?: string; lat: number; lon: number; arrival?: { scheduledTime?: string } };
    legGeometry?: { points?: string; length?: number };
}

interface Itinerary {
    start: string;
    end: string;
    duration: number;
    numberOfTransfers: number;
    waitingTime: number;
    walkDistance: number;
    legs: PlannerLeg[];
}

type Suggestion = {
    name: string;
    subtitle?: string;
    type: "stop" | "place";
    lat: number;
    lon: number;
};

type Point = { name: string; lat: number; lon: number; selected?: boolean };

const originQuery = ref("");
const destQuery = ref("");
const origin = ref<Point | null>(null);
const destination = ref<Point | null>(null);
const originSuggestions = ref<Suggestion[]>([]);
const destSuggestions = ref<Suggestion[]>([]);
const focusedField = ref<"origin" | "dest" | null>(null);
const searching = ref(false);
const planned = ref(false);
const itineraries = ref<Itinerary[]>([]);
const selectedItinerary = ref<number | null>(null);
const error = ref("");
const usingMyLocation = ref(false);

const timeNow = ref(true);
const dateTime = ref("");
const arriveBy = ref(false);

const plannerMapRef = ref<{ map: MapLibreMap | null } | null>(null);
const focusPopup = ref<{ name: string; lat: number; lon: number } | null>(null);

let geocodeSeq = 0;
let debounce: ReturnType<typeof setTimeout> | null = null;

function watchField(query: string, field: "origin" | "dest") {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(async () => {
        const q = query.trim();
        if (q.length < 3) {
            if (field === "origin") originSuggestions.value = [];
            else destSuggestions.value = [];
            return;
        }
        const seq = ++geocodeSeq;
        // Photon (Komoot) es el geocodificador principal: encuentra calles,
        // direcciones y lugares. Además añadimos paradas de transporte.
        const [geo, stops] = await Promise.all([
            api<{ data: Array<{ name: string; city?: string; lat: number; lon: number }> }>(`/api/geocode?q=${encodeURIComponent(q)}&limit=6`),
            api<Array<{ code: string; name: string; customName?: string; latitude?: string; longitude?: string; customLatitude?: string; customLongitude?: string }>>(`/api/stops?search=${encodeURIComponent(q)}&limit=6`),
        ]);
        if (seq !== geocodeSeq) return;

        const suggestions: Suggestion[] = [];
        for (const s of stops ?? []) {
            const lat = s.customLatitude ?? s.latitude;
            const lon = s.customLongitude ?? s.longitude;
            if (!lat || !lon) continue;
            suggestions.push({
                name: s.customName || s.name,
                subtitle: s.code,
                type: "stop",
                lat: parseFloat(lat),
                lon: parseFloat(lon),
            });
        }
        for (const g of geo?.data ?? []) {
            if (suggestions.length >= 12) break;
            suggestions.push({
                name: g.name,
                subtitle: g.city ? g.city : undefined,
                type: "place",
                lat: g.lat,
                lon: g.lon,
            });
        }
        if (field === "origin") originSuggestions.value = suggestions;
        else destSuggestions.value = suggestions;
    }, 300);
}

watch(originQuery, (q) => watchField(q, "origin"));
watch(destQuery, (q) => watchField(q, "dest"));

function selectOrigin(p: Suggestion) {
    origin.value = { name: p.name, lat: p.lat, lon: p.lon };
    originQuery.value = p.name;
    originSuggestions.value = [];
    focusedField.value = null;
}

function selectDest(p: Suggestion) {
    destination.value = { name: p.name, lat: p.lat, lon: p.lon };
    destQuery.value = p.name;
    destSuggestions.value = [];
    focusedField.value = null;
}

function useMyLocation() {
    if (!navigator.geolocation) return;
    usingMyLocation.value = true;
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            origin.value = { name: t("map.yourLocation"), lat: pos.coords.latitude, lon: pos.coords.longitude };
            originQuery.value = t("map.yourLocation");
            usingMyLocation.value = false;
        },
        () => { usingMyLocation.value = false; },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
}

const timeValue = computed(() => {
    if (timeNow.value) return undefined;
    if (!dateTime.value) return undefined;
    const d = new Date(dateTime.value);
    return d.toISOString();
});

async function searchTrip() {
    if (!origin.value || !destination.value) {
        error.value = !origin.value ? t("planner.selectOrigin") : t("planner.selectDestination");
        return;
    }
    error.value = "";
    searching.value = true;
    planned.value = false;
    trackEvent("planner_searched", {
        from: origin.value.name,
        to: destination.value.name,
        arriveBy: arriveBy.value ? "1" : "0",
    });
    const query = [
        `fromLat=${origin.value.lat}`, `fromLon=${origin.value.lon}`,
        `toLat=${destination.value.lat}`, `toLon=${destination.value.lon}`,
        timeValue.value ? `time=${encodeURIComponent(timeValue.value)}` : "",
        arriveBy.value ? "arriveBy=true" : "",
    ].filter(Boolean).join("&");
    const res = await api<{ itineraries: Itinerary[] }>(`/api/plan?${query}`);
    searching.value = false;
    if (!res) {
        error.value = t("planner.noResults");
        return;
    }
    itineraries.value = res.itineraries || [];
    planned.value = true;
    if (itineraries.value.length) {
        selectedItinerary.value = 0;
        nextTick(() => fitMapToItinerary());
    } else {
        error.value = t("planner.noResults");
    }
}

function fmtTime(iso: string | undefined): string {
    if (!iso) return "";
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function fmtDuration(secs: number): string {
    const h = Math.floor(secs / 3600);
    const m = Math.round((secs % 3600) / 60);
    if (h > 0) return `${h}h ${m}min`;
    return `${m}min`;
}

function fmtWalk(km: number): string {
    if (km < 1) return `${Math.round(km * 1000)}m`;
    return `${km.toFixed(1)}km`;
}

const modeIcon: Record<string, string> = {
    WALK: "directions_walk",
    BUS: "directions_bus",
    RAIL: "train",
    TRAM: "tram",
    SUBWAY: "subway",
    FERRY: "ferry",
    COACH: "airport_shuttle",
};

function modeLabel(mode: string): string {
    const map: Record<string, string> = {
        WALK: t("planner.walk"),
        BUS: t("planner.bus"),
        RAIL: t("planner.rail"),
        TRAM: t("planner.tram"),
        SUBWAY: t("planner.subway"),
        FERRY: t("planner.ferry"),
    };
    return map[mode] || mode;
}

function legColor(leg: PlannerLeg): string {
    if (!leg.transitLeg) return "#94a3b8";
    return getLineColor(leg.route?.shortName || leg.route?.gtfsId || "route");
}

const selected = computed(() => selectedItinerary.value != null ? itineraries.value[selectedItinerary.value] : null);

const mapRouteCoords = computed<[number, number][]>(() => {
    const it = selected.value;
    if (!it) return [];
    const coords: [number, number][] = [];
    for (const leg of it.legs) {
        if (leg.legGeometry?.points) {
            const decoded = decodePolyline(leg.legGeometry.points);
            coords.push(...decoded);
        }
    }
    return coords;
});

function toLngLat(coords: [number, number][]): [number, number][] {
    return coords;
}

function fitMapToItinerary() {
    const m = plannerMapRef.value?.map;
    const coords = mapRouteCoords.value;
    if (!m || coords.length < 2) return;
    const lons = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    m.fitBounds(
        [
            [Math.min(...lons), Math.min(...lats)],
            [Math.max(...lons), Math.max(...lats)],
        ],
        { padding: 40, maxZoom: 15, duration: 400 },
    );
}

function focusPoint(p: { name?: string; lat: number; lon: number }) {
    const m = plannerMapRef.value?.map;
    if (!m) return;
    m.jumpTo({ center: [p.lon, p.lat], zoom: Math.max(m.getZoom(), 15) });
    focusPopup.value = { name: p.name || "", lat: p.lat, lon: p.lon };
    setTimeout(() => { focusPopup.value = null; }, 3000);
}

function goToLine(leg: PlannerLeg) {
    const code = leg.route?.gtfsId?.split(":")[1] || leg.route?.shortName;
    if (code) router.push(`/lineas/${code}`);
}

function goToStop(leg: PlannerLeg, side: "from" | "to") {
    const stop = leg[side]?.name;
    void stop;
    const code = (side === "from" ? leg.from : leg.to) as any;
    if (code?.stop?.code) router.push(`/paradas/${code.stop.code}`);
}

watch(selectedItinerary, () => nextTick(() => fitMapToItinerary()));
</script>

<template>
    <div class="relative h-dvh overflow-y-auto no-scrollbar bg-slate-50 text-slate-900 pb-24">
        <!-- Map background -->
        <div class="fixed top-0 inset-x-0 z-0" style="height:40vh">
            <MapView
                ref="plannerMapRef"
                theme="light"
                class="w-full h-full"
                :center="[-2.93, 43.26]"
                :zoom="12"
            >
                <MapRoute v-if="mapRouteCoords.length > 1" :coordinates="toLngLat(mapRouteCoords)" :color="'#6366f1'" :width="4" :opacity="0.8" />
                <MapMarker v-if="origin" :longitude="origin.lon" :latitude="origin.lat">
                    <MarkerContent>
                        <div class="size-4 rounded-full bg-emerald-500 border-2 border-white shadow-md"></div>
                    </MarkerContent>
                </MapMarker>
                <MapMarker v-if="destination" :longitude="destination.lon" :latitude="destination.lat">
                    <MarkerContent>
                        <div class="size-4 rounded-full bg-rose-500 border-2 border-white shadow-md"></div>
                    </MarkerContent>
                </MapMarker>
                <MapPopup v-if="focusPopup" :longitude="focusPopup.lon" :latitude="focusPopup.lat" :close-button="true" @close="focusPopup = null">
                    <p class="text-sm font-semibold">{{ focusPopup.name }}</p>
                </MapPopup>
            </MapView>
            <div class="pointer-events-none absolute bottom-0 inset-x-0 h-12 bg-gradient-to-b from-transparent to-slate-50"></div>
        </div>

        <!-- Sheet -->
        <div class="relative z-10 mt-[32vh]">
            <section class="rounded-t-3xl bg-slate-50 shadow-[0_-8px_24px_-8px_rgba(15,23,42,0.15)] min-h-[70vh]">
                <div class="pt-2.5 pb-1 flex justify-center">
                    <span class="h-1.5 w-10 rounded-full bg-slate-200" />
                </div>

                <div class="px-5 pt-2 pb-3">
                    <div class="flex items-center justify-between">
                        <div>
                            <p class="text-xs font-medium uppercase tracking-[0.18em] text-primary/70">{{ t('app.transport') }}</p>
                            <h1 class="mt-0.5 text-xl font-bold tracking-tight">{{ t('planner.title') }}</h1>
                        </div>
                        <button @click="router.back()" class="h-10 w-10 grid place-items-center rounded-full bg-white shadow-sm text-primary active:scale-95 transition-transform cursor-pointer">
                            <span class="material-symbols-outlined text-[22px]">arrow_back</span>
                        </button>
                    </div>

                    <!-- Origin -->
                    <div class="mt-4 relative">
                        <label class="text-[11px] font-bold uppercase tracking-wide text-slate-500">{{ t('planner.origin') }}</label>
                        <div class="mt-1 flex items-center gap-2">
                            <span class="material-symbols-outlined text-emerald-500 text-[18px]">trip_origin</span>
                            <input
                                v-model="originQuery"
                                :placeholder="t('planner.origin')"
                                @focus="focusedField = 'origin'"
                                @blur="() => setTimeout(() => focusedField = null, 200)"
                                class="w-full h-11 px-3 rounded-xl bg-white border border-slate-200 text-sm font-medium outline-none focus:ring-2 focus:ring-primary/40"
                            />
                            <button @click="useMyLocation" :disabled="usingMyLocation" class="shrink-0 h-11 px-3 rounded-xl bg-primary/10 text-primary text-xs font-bold active:scale-95 transition-transform cursor-pointer" :class="usingMyLocation ? 'opacity-60' : ''">
                                <span class="material-symbols-outlined text-[18px] align-middle">my_location</span>
                            </button>
                        </div>
                        <ul v-if="focusedField === 'origin' && originSuggestions.length" class="absolute z-30 mt-1 w-full bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
                            <li v-for="(p, i) in originSuggestions" :key="i">
                                <button @click.prevent="selectOrigin(p)" class="w-full text-left px-3 py-2.5 hover:bg-slate-50 active:bg-slate-100 text-sm flex items-center gap-2.5">
                                    <span class="material-symbols-outlined text-[16px] shrink-0" :class="p.type === 'stop' ? 'text-primary' : 'text-slate-400'">{{ p.type === 'stop' ? 'stop_circle' : 'location_on' }}</span>
                                    <span class="min-w-0">
                                        <span class="font-semibold block truncate">{{ p.name }}</span>
                                        <span v-if="p.subtitle" class="text-xs text-slate-400 block truncate">{{ p.subtitle }}</span>
                                    </span>
                                    <span class="ml-auto shrink-0 text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded" :class="p.type === 'stop' ? 'bg-primary/10 text-primary' : 'bg-slate-100 text-slate-500'">{{ p.type === 'stop' ? t('planner.stop') : t('planner.place') }}</span>
                                </button>
                            </li>
                        </ul>
                    </div>

                    <!-- Destination -->
                    <div class="mt-3 relative">
                        <label class="text-[11px] font-bold uppercase tracking-wide text-slate-500">{{ t('planner.destination') }}</label>
                        <div class="mt-1 flex items-center gap-2">
                            <span class="material-symbols-outlined text-rose-500 text-[18px]">location_on</span>
                            <input
                                v-model="destQuery"
                                :placeholder="t('planner.destination')"
                                @focus="focusedField = 'dest'"
                                @blur="() => setTimeout(() => focusedField = null, 200)"
                                class="w-full h-11 px-3 rounded-xl bg-white border border-slate-200 text-sm font-medium outline-none focus:ring-2 focus:ring-primary/40"
                            />
                        </div>
                        <ul v-if="focusedField === 'dest' && destSuggestions.length" class="absolute z-30 mt-1 w-full bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
                            <li v-for="(p, i) in destSuggestions" :key="i">
                                <button @click.prevent="selectDest(p)" class="w-full text-left px-3 py-2.5 hover:bg-slate-50 active:bg-slate-100 text-sm flex items-center gap-2.5">
                                    <span class="material-symbols-outlined text-[16px] shrink-0" :class="p.type === 'stop' ? 'text-primary' : 'text-slate-400'">{{ p.type === 'stop' ? 'stop_circle' : 'location_on' }}</span>
                                    <span class="min-w-0">
                                        <span class="font-semibold block truncate">{{ p.name }}</span>
                                        <span v-if="p.subtitle" class="text-xs text-slate-400 block truncate">{{ p.subtitle }}</span>
                                    </span>
                                    <span class="ml-auto shrink-0 text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded" :class="p.type === 'stop' ? 'bg-primary/10 text-primary' : 'bg-slate-100 text-slate-500'">{{ p.type === 'stop' ? t('planner.stop') : t('planner.place') }}</span>
                                </button>
                            </li>
                        </ul>
                    </div>

                    <!-- Time options -->
                    <div class="mt-3 flex items-center gap-2">
                        <button
                            @click="timeNow = true"
                            :class="['flex-1 rounded-xl py-2.5 text-sm font-bold transition-all cursor-pointer', timeNow ? 'bg-white shadow-sm border border-slate-200 text-primary' : 'bg-slate-100 text-slate-500']"
                        >
                            {{ t('planner.now') }}
                        </button>
                        <input
                            v-if="!timeNow"
                            v-model="dateTime"
                            type="datetime-local"
                            class="flex-1 h-11 px-3 rounded-xl bg-white border border-slate-200 text-sm outline-none"
                        />
                        <button
                            v-else
                            @click="timeNow = false"
                            class="flex-1 rounded-xl py-2.5 text-sm font-bold text-slate-500 bg-slate-100 hover:bg-slate-200 transition-all cursor-pointer"
                        >
                            {{ t('planner.departure') }}
                        </button>
                        <button
                            @click="arriveBy = !arriveBy"
                            :class="['rounded-xl px-4 py-2.5 text-sm font-bold transition-all cursor-pointer', arriveBy ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500']"
                        >
                            {{ arriveBy ? t('planner.arrival') : t('planner.departure') }}
                        </button>
                    </div>

                    <button
                        @click="searchTrip"
                        :disabled="searching"
                        class="mt-4 w-full rounded-2xl bg-primary text-white font-bold py-3.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60"
                    >
                        <span v-if="searching" class="material-symbols-outlined animate-spin inline-block align-middle mr-1">progress_activity</span>
                        {{ searching ? t('planner.searching') : t('planner.search') }}
                    </button>
                    <p v-if="error" class="mt-2 text-xs text-red-500 font-medium text-center">{{ error }}</p>
                </div>

                <!-- Results -->
                <div v-if="planned" class="px-4 pb-4">
                    <p v-if="itineraries.length === 0 && !searching" class="text-center text-sm text-slate-500 py-6">{{ t('planner.noResults') }}</p>
                    <div v-for="(it, idx) in itineraries" :key="idx" class="mb-3">
                        <button
                            @click="selectedItinerary = idx"
                            :class="['w-full text-left bg-white rounded-2xl border p-4 transition-all cursor-pointer', selectedItinerary === idx ? 'border-primary ring-2 ring-primary/20' : 'border-slate-100 shadow-sm']"
                        >
                            <div class="flex items-center justify-between">
                                <div class="flex items-baseline gap-2">
                                    <span class="text-xl font-black">{{ fmtTime(it.start) }}</span>
                                    <span class="material-symbols-outlined text-slate-400 text-[16px]">arrow_forward</span>
                                    <span class="text-xl font-black">{{ fmtTime(it.end) }}</span>
                                </div>
                                <div class="flex items-center gap-2">
                                    <span class="text-xs font-bold text-slate-500">{{ fmtDuration(it.duration) }}</span>
                                    <span v-if="it.numberOfTransfers" class="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold text-slate-500">
                                        {{ it.numberOfTransfers === 1 ? t('planner.transfers', { count: 1 }) : t('planner.transfersPlural', { count: it.numberOfTransfers }) }}
                                    </span>
                                </div>
                            </div>
                            <!-- Legs summary -->
                            <div class="mt-3 flex flex-wrap gap-1.5">
                                <span v-for="(leg, li) in it.legs" :key="li" class="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold" :class="leg.transitLeg ? 'text-white' : 'bg-slate-100 text-slate-500'" :style="leg.transitLeg ? { backgroundColor: legColor(leg) } : {}">
                                    <span class="material-symbols-outlined text-[13px]">{{ modeIcon[leg.mode] || 'directions_transit' }}</span>
                                    <span v-if="leg.transitLeg">{{ leg.route?.shortName || leg.route?.gtfsId?.split(':')[1] }}</span>
                                    <span v-else>{{ fmtWalk(leg.distance) }}</span>
                                </span>
                            </div>
                            <!-- Expandable legs detail -->
                            <div v-if="selectedItinerary === idx" class="mt-3 pt-3 border-t border-slate-100 space-y-2">
                                <div v-for="(leg, li) in it.legs" :key="'d' + li" class="flex gap-2.5">
                                    <div class="flex flex-col items-center">
                                        <span class="material-symbols-outlined text-[16px] shrink-0" :class="leg.transitLeg ? 'text-primary' : 'text-slate-400'">{{ modeIcon[leg.mode] || 'directions_transit' }}</span>
                                        <span v-if="li < it.legs.length - 1" class="flex-1 w-px bg-slate-200"></span>
                                    </div>
                                    <div class="flex-1 pb-2 min-w-0">
                                        <div class="flex items-center justify-between gap-2">
                                            <p class="text-sm font-bold truncate">
                                                <button v-if="leg.transitLeg && leg.route?.gtfsId" @click.stop="goToLine(leg)" class="text-primary underline-offset-2 hover:underline">
                                                    {{ leg.route?.shortName || leg.route?.gtfsId?.split(':')[1] }}
                                                </button>
                                                <span v-else class="text-slate-900">{{ modeLabel(leg.mode) }}</span>
                                            </p>
                                            <span class="text-xs font-bold text-slate-500 shrink-0">{{ fmtDuration(leg.duration) }}</span>
                                        </div>
                                        <div class="mt-1 flex flex-col gap-0.5 text-xs text-slate-600">
                                            <button v-if="leg.from" @click.stop="focusPoint(leg.from)" class="text-left hover:text-primary">
                                                <span class="text-slate-400">{{ fmtTime(leg.from.departure?.scheduledTime) }}</span>
                                                <span class="font-semibold ml-1">{{ leg.from.name }}</span>
                                            </button>
                                            <button v-if="leg.to" @click.stop="focusPoint(leg.to)" class="text-left hover:text-primary">
                                                <span class="text-slate-400">{{ fmtTime(leg.to.arrival?.scheduledTime) }}</span>
                                                <span class="font-semibold ml-1">{{ leg.to.name }}</span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </button>
                    </div>
                </div>

                <div class="h-24"></div>
            </section>
        </div>
    </div>
</template>
