<script setup lang="ts">
import { api } from "../api";
import { toggleFavoriteStop, isFavoriteStop, getAllFavoriteStops } from "../favorites";
import { Map as MapView, MapMarker, MarkerContent, MapRoute, MapArc, type MapArcDatum } from "../../components/ui/map";
import type { Map as MapLibreMap } from "maplibre-gl";
import { decodePolyline } from "../../lib/polyline";
import { Footprints, Navigation, Clock, Flame, User } from "lucide-vue-next";
import { useWebSocket } from "../../composables/useWebSocket";
import { trackEvent } from "../../lib/umami";
import { useI18n } from "vue-i18n";
import Skeleton from "boneyard-js/vue";
import NearbyLineCard, { type NearbyLineEntry } from "./NearbyLineCard.vue";
import ArrivalAlertButton from "./ArrivalAlertButton.vue";
import TimetableSheet from "../../components/ui/TimetableSheet.vue";
import { ref, onMounted, onUnmounted, computed, watch, nextTick } from "vue";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const code = route.params.code as string;
const stopName = ref("Parada " + code);
const stopCompany = ref("");
const stopTimes = ref<Array<{ minutes: number[]; destiny: string; line: string }>>([]);
const timesLoading = ref(true);
let unsubTimes: (() => void) | null = null;
const isFav = ref(false);
const favLines = ref<string[]>([]);
const stopCoords = ref<{ lat: number; lon: number } | null>(null);

const stopMapRef = ref<{ map: MapLibreMap | null } | null>(null);
const userLocation = ref<{ lat: number; lon: number } | null>(null);

const timetableOpen = ref(false);
const timetableInfo = ref<{ line: string; displayCode: string; lineName: string; stopCode: string; stopName: string; company?: string; destination: string } | null>(null);

function openTimetable(payload: { line: string; displayCode: string; lineName: string; stopCode: string; stopName: string; company?: string; destination: string }) {
    timetableInfo.value = payload;
    timetableOpen.value = true;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Ruta andando real calculada con OTP (plan WALK). Si OTP no está disponible
// se usa como fallback la estimación en línea recta (haversine).
const walkingRoute = ref<[number, number][] | null>(null);
const walkingKm = ref<number | null>(null);
const walkingSecs = ref<number | null>(null);
const walkingLoading = ref(false);

async function fetchWalkingRoute() {
    const from = userLocation.value;
    const to = stopCoords.value;
    if (!from || !to) return;
    walkingLoading.value = true;
    const q = [
        `fromLat=${from.lat}`, `fromLon=${from.lon}`,
        `toLat=${to.lat}`, `toLon=${to.lon}`,
        `modes=walk`, `numItineraries=1`,
    ].join("&");
    const res = await api<{ itineraries: Array<{
        walkDistance?: number;
        duration?: number;
        legs: Array<{ mode?: string; transitLeg?: boolean; distance?: number; duration?: number; legGeometry?: { points?: string } }>;
    }> }>(`/api/plan?${q}`);
    walkingLoading.value = false;

    const it = res?.itineraries?.[0];
    const walkLeg = it?.legs?.find((l) => l.mode === "WALK" || l.transitLeg === false) || it?.legs?.[0];
    const points = walkLeg?.legGeometry?.points;

    walkingRoute.value = points ? decodePolyline(points) : null;
    walkingKm.value = walkLeg?.distance != null ? walkLeg.distance / 1000 : (it?.walkDistance != null ? it.walkDistance / 1000 : null);
    walkingSecs.value = walkLeg?.duration != null ? walkLeg.duration : (it?.duration != null ? it.duration : null);

    if (walkingRoute.value?.length) nextTick(() => fitMapToUserAndStop());
}

const distanceKm = computed<number | null>(() => {
    if (walkingKm.value != null) return walkingKm.value;
    if (!userLocation.value || !stopCoords.value) return null;
    return haversineKm(userLocation.value.lat, userLocation.value.lon, stopCoords.value.lat, stopCoords.value.lon);
});
const distanceText = computed<string | null>(() => {
    if (distanceKm.value == null) return null;
    return distanceKm.value < 0.1 ? distanceKm.value.toFixed(2) : distanceKm.value.toFixed(1);
});
const walkMinutes = computed<number | null>(() => {
    if (walkingSecs.value != null) return Math.max(1, Math.round(walkingSecs.value / 60));
    return distanceKm.value == null ? null : Math.max(1, Math.round((distanceKm.value / 5) * 60));
});
const walkCalories = computed<number | null>(() =>
    distanceKm.value == null ? null : Math.max(1, Math.round(distanceKm.value * 60)),
);

// Fallback visual: arco en línea recta solo si OTP no ha devuelto la ruta.
const arcData = computed<MapArcDatum[]>(() => {
    if (walkingRoute.value?.length) return [];
    if (!userLocation.value || !stopCoords.value) return [];
    return [{
        id: "user-to-stop",
        from: [userLocation.value.lon, userLocation.value.lat],
        to: [stopCoords.value.lon, stopCoords.value.lat],
    }];
});

function fitMapToUserAndStop() {
    const m = stopMapRef.value?.map;
    if (!m || !stopCoords.value || !userLocation.value) return;
    const pts: [number, number][] = walkingRoute.value?.length
        ? walkingRoute.value
        : [
              [userLocation.value.lon, userLocation.value.lat],
              [stopCoords.value.lon, stopCoords.value.lat],
          ];
    const lons = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    m.fitBounds(
        [
            [Math.min(...lons), Math.min(...lats)],
            [Math.max(...lons), Math.max(...lats)],
        ],
        { padding: 44, maxZoom: 16, duration: 500 },
    );
}

watch(
    [() => stopMapRef.value?.map, stopCoords, userLocation],
    () => nextTick(() => fitMapToUserAndStop()),
);

watch([userLocation, stopCoords], () => {
    if (userLocation.value && stopCoords.value) fetchWalkingRoute();
});

function goBack() {
    const line = route.query.line as string | undefined;
    if (line) {
        router.push({ path: `/lineas/${line}`, hash: `#stop-${code}` });
    } else {
        router.back();
    }
}

function shareUrl(path: string) {
    const url = window.location.origin + path;
    trackEvent("stop_shared", { stop: code });
    if (navigator.share) {
        navigator.share({ url });
    } else {
        navigator.clipboard?.writeText(url);
    }
}

async function toggleFav() {
    const apiLines = await api<string[]>(`/api/stops/${code}/lines`);
    const timesLines = stopTimes.value.map((t) => t.line).filter(Boolean);
    const lines = [...new Set([...(apiLines || []), ...timesLines])];
    isFav.value = await toggleFavoriteStop({ code, name: stopName.value, lines });
    trackEvent(isFav.value ? "stop_favorited" : "stop_unfavorited", { stop: code });
}

onMounted(async () => {
    const stop = await api<{ name: string; latitude?: string; longitude?: string; company?: string }>(`/api/stops/${code}`);
    if (stop) {
        stopName.value = stop.name;
        stopCompany.value = stop.company || "";
        if (stop.latitude && stop.longitude) {
            stopCoords.value = { lat: parseFloat(stop.latitude), lon: parseFloat(stop.longitude) };
        }
    }
    const coords = await api<{ latitude: string; longitude: string }>(`/api/stops/${code}/coordinates`);
    if (coords && !stopCoords.value) {
        stopCoords.value = { lat: parseFloat(coords.latitude), lon: parseFloat(coords.longitude) };
    }
    isFav.value = await isFavoriteStop(code);
    const lineQuery = route.query.line as string | undefined;
    if (lineQuery) {
        const bizkaibusLines = await api<string[]>(`/api/stops/${code}/lines`);
        if (bizkaibusLines?.includes(lineQuery)) {
            stopCompany.value = "bizkaibus";
        }
    }
    trackEvent("stop_detail_viewed", { stop: code, company: stopCompany.value || "unknown", fromLine: lineQuery || null });
    fetchTimes();
    addVisibilityHandler();
    if (typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                userLocation.value = { lat: pos.coords.latitude, lon: pos.coords.longitude };
            },
            () => {},
            { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
        );
    }
});

onUnmounted(() => {
    removeVisibilityHandler();
    if (unsubTimes) unsubTimes();
});

function fetchTimes() {
    timesLoading.value = true;
    const { fetchTimesWithFallback } = useWebSocket();
    unsubTimes = fetchTimesWithFallback(code, (data: any) => {
        stopTimes.value = data as Array<{ minutes: number[]; destiny: string; line: string }>;
        timesLoading.value = false;
    }, 5000, stopCompany.value || undefined);
}

let visibilityHandler: (() => void) | null = null;
function addVisibilityHandler() {
    if (typeof document === "undefined" || visibilityHandler) return;
    visibilityHandler = () => {
        if (document.visibilityState === "visible") {
            stopTimes.value = [];
            timesLoading.value = true;
        }
    };
    document.addEventListener("visibilitychange", visibilityHandler);
}
function removeVisibilityHandler() {
    if (typeof document !== "undefined" && visibilityHandler) {
        document.removeEventListener("visibilitychange", visibilityHandler);
        visibilityHandler = null;
    }
}

const nearbyCards = computed(() => {
    const stopLat = stopCoords.value?.lat ?? 0;
    const stopLon = stopCoords.value?.lon ?? 0;
    return stopTimes.value.map((t) => {
        const entry: NearbyLineEntry = {
            direction: t.destiny,
            destination: t.destiny,
            stop: {
                code,
                name: stopName.value,
                distance: 0,
                latitude: stopLat,
                longitude: stopLon,
                company: stopCompany.value || undefined,
            },
            times: [{ minutes: t.minutes, destiny: t.destiny, line: t.line }],
            timesLoading: false,
        };
        return {
            line: t.line,
            displayCode: t.line,
            lineName: "",
            entries: [entry],
        };
    });
});
</script>

<template>
    <div class="font-display bg-slate-50 h-dvh overflow-hidden flex flex-col">
        <div class="flex items-center bg-white/80 backdrop-blur-xl px-4 pt-3 md:pt-4 pb-3 justify-between sticky top-0 z-20">
            <button @click="goBack" class="text-slate-900 flex size-10 shrink-0 items-center justify-center rounded-full active:bg-slate-100 transition-colors cursor-pointer">
                <span class="material-symbols-outlined text-[24px]">arrow_back_ios_new</span>
            </button>
            <div class="flex flex-col items-center flex-1 px-2">
                <span class="text-[10px] font-bold text-slate-500 uppercase tracking-[0.1em]">{{ t('stopDetail.stop') }} {{ code }}</span>
                <h2 class="text-slate-900 text-lg font-extrabold leading-tight tracking-tight text-center truncate w-full">{{ stopName }}</h2>
            </div>
            <div class="flex items-center gap-1">
                <button @click="shareUrl(`/paradas/${code}`)" class="flex items-center justify-center rounded-full size-10 text-slate-400 active:scale-95 transition-transform">
                    <span class="material-symbols-outlined text-[24px]">share</span>
                </button>
                <button @click="toggleFav" class="flex items-center justify-center rounded-full size-10 active:scale-95 transition-transform" :class="isFav ? 'text-rose-500' : 'text-slate-300'">
                    <span class="material-symbols-outlined text-[24px]" :class="isFav ? 'icon-filled' : ''">favorite</span>
                </button>
            </div>
        </div>

        <div class="flex-1 overflow-y-auto hide-scrollbar pb-32 md:pb-4">
            <div class="px-4 py-2">
                <div class="relative w-full aspect-[2/1] max-h-[350px] rounded-2xl overflow-hidden ring-1 ring-slate-200 bg-slate-100">
                    <MapView
                        ref="stopMapRef"
                        v-if="stopCoords"
                        theme="light"
                        class="absolute inset-0"
                        :center="[stopCoords.lon, stopCoords.lat]"
                        :zoom="16"
                    >
                        <MapRoute
                            v-if="walkingRoute?.length"
                            :coordinates="walkingRoute"
                            color="#f59e0b"
                            :width="3"
                            :opacity="0.9"
                            :dash-array="[5, 4]"
                        />
                        <MapArc
                            v-else-if="arcData.length"
                            :data="arcData"
                            :paint="{ 'line-color': '#f59e0b', 'line-width': 3, 'line-opacity': 0.9, 'line-dasharray': [5, 4] }"
                        />
                        <MapMarker v-if="userLocation" :longitude="userLocation.lon" :latitude="userLocation.lat">
                            <MarkerContent>
                                <div class="relative flex items-center justify-center size-8">
                                    <div class="absolute inset-0 rounded-full bg-primary/30 animate-ping"></div>
                                    <div class="relative size-5 bg-primary border-2 border-white rounded-full shadow-md grid place-items-center">
                                        <User class="size-3 text-white" />
                                    </div>
                                </div>
                            </MarkerContent>
                        </MapMarker>
                        <MapMarker :longitude="stopCoords.lon" :latitude="stopCoords.lat">
                            <MarkerContent>
                                <div class="relative flex items-center justify-center size-8">
                                    <div class="absolute inset-0 rounded-full bg-orange-500/30 animate-ping"></div>
                                    <div class="relative size-4 bg-orange-500 border-2 border-white rounded-full shadow-md"></div>
                                </div>
                            </MarkerContent>
                        </MapMarker>
                    </MapView>

                    <div
                        v-if="distanceKm != null"
                        class="absolute top-2 left-2 z-10 rounded-lg border border-slate-200 bg-white/95 p-2.5 shadow-lg backdrop-blur-md"
                    >
                        <div class="mb-1.5 flex items-center gap-1.5">
                            <Footprints class="size-3.5 text-primary" />
                            <span class="text-xs font-semibold text-slate-700">{{ t('stopDetail.walkToStop') }}</span>
                        </div>
                        <div class="grid grid-cols-3 gap-2.5 text-center">
                            <div>
                                <div class="text-slate-400 mb-0.5 flex items-center justify-center gap-1"><Navigation class="size-3" /></div>
                                <div class="text-sm font-bold text-slate-900">{{ distanceText }}</div>
                                <div class="text-slate-400 text-[9px] uppercase font-medium">{{ t('common.km') }}</div>
                            </div>
                            <div>
                                <div class="text-slate-400 mb-0.5 flex items-center justify-center gap-1"><Clock class="size-3" /></div>
                                <div class="text-sm font-bold text-slate-900">{{ walkMinutes }}</div>
                                <div class="text-slate-400 text-[9px] uppercase font-medium">{{ t('common.min') }}</div>
                            </div>
                            <div>
                                <div class="text-slate-400 mb-0.5 flex items-center justify-center gap-1"><Flame class="size-3" /></div>
                                <div class="text-sm font-bold text-slate-900">{{ walkCalories }}</div>
                                <div class="text-slate-400 text-[9px] uppercase font-medium">{{ t('common.cal') }}</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div class="px-5 pt-6 pb-2 flex justify-between items-end">
                <div>
                    <h1 class="text-slate-900 text-[22px] font-black leading-tight tracking-tight">{{ t('stopDetail.nextDepartures') }}</h1>
                    <p class="text-slate-500 text-xs font-medium mt-1 flex items-center gap-1">
                        <span class="material-symbols-outlined text-[14px]">history</span>
                        {{ t('app.updatedSecondsAgo') }}
                    </p>
                </div>
            </div>

            <Skeleton name="stop-detail-times" :loading="timesLoading" transition animate="pulse">
                <template #fallback>
                    <div class="space-y-3 mx-4" aria-busy="true">
                        <div v-for="i in 3" :key="i" class="rounded-2xl overflow-hidden bg-slate-200 animate-pulse">
                            <div class="px-4 py-3 pb-5 flex items-center justify-between gap-3">
                                <div class="min-w-0 flex-1 space-y-2">
                                    <div class="h-7 w-16 rounded bg-slate-300" />
                                    <div class="h-4 w-32 rounded bg-slate-300" />
                                    <div class="h-3 w-24 rounded bg-slate-300" />
                                </div>
                                <div class="flex-shrink-0 text-center min-w-[52px] space-y-1">
                                    <div class="h-8 w-14 rounded bg-slate-300" />
                                    <div class="h-3 w-10 rounded bg-slate-300 mx-auto" />
                                </div>
                            </div>
                        </div>
                    </div>
                </template>
                <div v-if="nearbyCards.length === 0" class="mx-4 my-3 p-4 text-center text-sm text-slate-500">{{ t('stopDetail.noTimes') }}</div>
                <div v-else class="mx-4 my-3 space-y-3">
                    <div v-for="card in nearbyCards" :key="card.line" class="space-y-1.5">
                        <NearbyLineCard
                            :line="card.line"
                            :display-code="card.displayCode"
                            :line-name="card.lineName"
                            :entries="card.entries"
                            show-schedule-footer
                            @focus-stop="() => {}"
                            @show-timetable="openTimetable"
                        />
                        <!-- BOTÓN AVÍSAME COMENTADO (sistema de push intacto)
                        <ArrivalAlertButton
                            v-if="card.entries[0]"
                            :stop-code="code"
                            :line="card.line"
                            :company="stopCompany || undefined"
                            :destination="card.entries[0].destination"
                        />
                        -->
                    </div>
                </div>
            </Skeleton>
        </div>

        <div class="fixed bottom-2 left-1/2 -translate-x-1/2 w-32 h-1.5 bg-slate-200 rounded-full z-40"></div>
    </div>

    <TimetableSheet
        v-if="timetableInfo"
        :open="timetableOpen"
        :stop-code="timetableInfo.stopCode"
        :stop-name="timetableInfo.stopName"
        :line="timetableInfo.line"
        :display-code="timetableInfo.displayCode"
        :line-name="timetableInfo.lineName"
        :company="timetableInfo.company"
        :destination="timetableInfo.destination"
        @close="timetableOpen = false"
    />
</template>
