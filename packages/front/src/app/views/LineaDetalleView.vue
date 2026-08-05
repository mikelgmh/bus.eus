<script setup lang="ts">
import { api, type LineDetail, type VehiclePos, type Alert, type RouteData, type Stop } from "../api";
import { Map as MapView, MapMarker, MarkerContent, MarkerTooltip, MapRoute, MapPopup } from "../../components/ui/map";
import type { Map as MapLibreMap } from "maplibre-gl";

import { toggleFavoriteLine, isFavoriteLine } from "../favorites";
import { useWebSocket } from "../../composables/useWebSocket";
import { trackEvent } from "../../lib/umami";
import { useI18n } from "vue-i18n";
import OdometerNumber from "../../components/ui/OdometerNumber.vue";
import Skeleton from "boneyard-js/vue";
import AnimatedWaveIcon from "../../components/ui/AnimatedWaveIcon.vue";
import ArrivalAlertButton from "./ArrivalAlertButton.vue";

const { t } = useI18n();

const route = useRoute();
const router = useRouter();
const code = route.params.code as string;

const loading = ref(true);
const line = ref<LineDetail | null>(null);
const vehicles = ref<VehiclePos[]>([]);
const alerts = ref<Alert[]>([]);
const routeData = ref<RouteData | null>(null);
const activeDirection = ref<"ida" | "vuelta">("ida");
const showAlertModal = ref(false);
const liveBusesEnabled = import.meta.env.PUBLIC_LIVE_BUSES === "true";

const vehiclesFooter = computed(() => vehicles.value.length === 1
    ? t('lineDetail.vehiclesOnRoute', { count: vehicles.value.length })
    : t('lineDetail.vehiclesOnRoutePlural', { count: vehicles.value.length }));

const stops = computed(() => {
    const s = activeDirection.value === "ida" ? (line.value?.paradasIda ?? []) : (line.value?.paradasVuelta ?? []);
    const rev = [...s].reverse();
    const route = activeRoute.value;
    if (route?.length && rev.length) {
        const withDist = rev.map((st) => {
            if (!st.coordinates) return { stop: st, dist: -1 };
            const snap = snapToRoute(st.coordinates.latitude, st.coordinates.longitude, route);
            return { stop: st, dist: snap.cumKm };
        });
        withDist.sort((a, b) => {
            if (a.dist === -1 && b.dist === -1) return 0;
            if (a.dist === -1) return 1;
            if (b.dist === -1) return -1;
            return a.dist - b.dist;
        });
        return withDist.map((x) => x.stop);
    }
    return rev;
});

const etas = computed((): Map<string, { eta: number | null }> => {
    const m = new Map<string, { eta: number | null }>();
    const vehs = vehiclesOnActiveRoute.value;
    for (const s of stops.value) {
        m.set(s.code, minETAForStop(s, vehs));
    }
    return m;
});
// For RENFE and similar providers with unreliable descriptions, use static labels
const useStaticLabels = computed(() => line.value?.company === "renfe");
const destination = computed(() => {
    if (useStaticLabels.value) return "Ida";
    const parts = (line.value?.name || "").split(/\s*-\s*/).filter(Boolean);
    return parts[parts.length - 1] || line.value?.name || "Ida";
});
const origin = computed(() => {
    if (useStaticLabels.value) return "Vuelta";
    const parts = (line.value?.name || "").split(/\s*-\s*/).filter(Boolean);
    return parts[0] || line.value?.name || "Vuelta";
});

import { getLineColor } from "../../lib/line-colors";
function lineColor(code: string): string { return getLineColor(code); }

const activeColor = computed(() => lineColor(code));
const isLineFav = ref(false);

async function toggleLineFav() {
    isLineFav.value = await toggleFavoriteLine({ code, name: line.value?.name });
    trackEvent(isLineFav.value ? "line_favorited" : "line_unfavorited", { line: code });
}

let refreshInterval: ReturnType<typeof setInterval> | null = null;

const lineMapRef = ref<{ map: MapLibreMap | null } | null>(null);
const focusedStop = ref<{ code: string; name: string; lat: number; lon: number } | null>(null);

function normalizeCode(c: string): string {
    return String(parseInt(c, 10));
}



const stopsWithVehicles = computed(() => {
    const vehAtStops = new Map<number, VehiclePos[]>();
    for (const v of vehiclesOnActiveRoute.value) {
        if (!v.stopPointRef) continue;
        const normRef = normalizeCode(v.stopPointRef);
        const idx = stops.value.findIndex((s) => normalizeCode(s.code) === normRef);
        if (idx >= 0) {
            const arr = vehAtStops.get(idx) ?? [];
            arr.push(v);
            vehAtStops.set(idx, arr);
        }
    }
    return vehAtStops;
});

const stopIndicesWithVehicles = computed(() => liveBusesEnabled ? new Set(Array.from(stopsWithVehicles.value.keys())) : new Set());

const stopDotsTop = ref<number[]>([]);
const nameWrapper = ref<HTMLElement | null>(null);
const nameText = ref<HTMLElement | null>(null);
const nameOverflows = ref(false);

function checkNameOverflow() {
    if (nameWrapper.value && nameText.value) {
        nameOverflows.value = nameText.value.scrollWidth > nameWrapper.value.clientWidth;
    }
}
function fmtMin(minutes: number): string {
    if (minutes > 70) {
        const h = Math.floor(minutes / 60);
        const m = minutes % 60;
        return `${h}h ${m}min`;
    }
    return `${minutes} min`;
}
const expandedStopCode = ref<string | null>(null);
const stopTimes = ref<Array<{ minutes: number[]; destiny: string; line: string }>>([]);
const timesLoading = ref(false);
let unsubTimes: (() => void) | null = null;

function fetchStopTimes(stopCode: string) {
    timesLoading.value = true;
    stopTimes.value = [];
    const { fetchTimesWithFallback } = useWebSocket();
    unsubTimes = fetchTimesWithFallback(stopCode, (data: any) => {
        stopTimes.value = data as Array<{ minutes: number[]; destiny: string; line: string }>;
        timesLoading.value = false;
    }, 5000, line.value?.company || undefined);
}

const mainTimes = computed(() => stopTimes.value.filter((t) => t.line === code));
const otherTimes = computed(() => stopTimes.value.filter((t) => t.line !== code));

function shareUrl(path: string) {
    const url = window.location.origin + path;
    trackEvent("line_shared", { line: code });
    if (navigator.share) {
        navigator.share({ url });
    } else {
        navigator.clipboard?.writeText(url);
    }
}

function toggleStopTimes(code: string) {
    if (expandedStopCode.value === code) {
        expandedStopCode.value = null;
        stopTimes.value = [];
        if (unsubTimes) { unsubTimes(); unsubTimes = null; }
        removeVisibilityHandler();
        return;
    }
    trackEvent("stop_times_expanded", { line: route.params.code as string, stop: code });
    expandedStopCode.value = code;
    fetchStopTimes(code);
    addVisibilityHandler();
}

let visibilityHandler: (() => void) | null = null;
function addVisibilityHandler() {
    if (typeof document === "undefined" || visibilityHandler) return;
    visibilityHandler = () => {
        if (document.visibilityState === "visible" && expandedStopCode.value) {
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

function measureStopDots() {
    const tops: number[] = [];
    const el = document.querySelector('[data-stop-list] > .relative');
    if (!el) return;
    const items = (el as HTMLElement).querySelectorAll('[data-stop-code]');
    for (const item of items) {
        const dot = (item as HTMLElement).querySelector('.stop-dot');
        tops.push(dot ? (dot as HTMLElement).offsetTop : 0);
    }
    stopDotsTop.value = tops;
}

const vehiclePositions = computed(() => {
    const positions: Array<{ top: number; color: string; label: string }> = [];
    const route = activeRoute.value;
    const stopPosMap = stopRoutePositions.value;
    const dotTops = stopDotsTop.value;
    const allStops = stops.value;
    if (!route?.length || !stopPosMap.size || !dotTops.length || !allStops.length) return positions;
    for (const v of vehiclesOnActiveRoute.value) {
        const vLat = parseFloat(v.latitude), vLon = parseFloat(v.longitude);
        const stopIdx = v.stopPointRef ? allStops.findIndex((s) => normalizeCode(s.code) === normalizeCode(v.stopPointRef)) : -1;
        if (!vLat || !vLon) {
            if (stopIdx >= 0) {
                positions.push({ top: dotTops[stopIdx] ?? 0, color: activeColor.value, label: v.vehicleRef });
            }
            continue;
        }
        const vPos = snapToRoute(vLat, vLon, route);
        const firstKm = stopPosMap.get(allStops[0]?.code)?.cumKm ?? 0;
        const lastKm = stopPosMap.get(allStops[allStops.length - 1]?.code)?.cumKm ?? 0;
        if (vPos.cumKm < firstKm - 0.5 || vPos.cumKm > lastKm + 0.5) {
            if (stopIdx >= 0) positions.push({ top: dotTops[stopIdx] ?? 0, color: activeColor.value, label: v.vehicleRef });
            continue;
        }
        let segIdx = -1;
        let segProgress = 0;
        for (let i = 1; i < allStops.length; i++) {
            const prev = stopPosMap.get(allStops[i - 1]?.code);
            const curr = stopPosMap.get(allStops[i]?.code);
            if (!prev || !curr) continue;
            if (vPos.cumKm >= prev.cumKm && vPos.cumKm <= curr.cumKm) {
                segIdx = i;
                const segKm = curr.cumKm - prev.cumKm;
                segProgress = segKm > 0 ? (vPos.cumKm - prev.cumKm) / segKm : 0;
                break;
            }
        }
        if (segIdx < 0) continue;
        let top: number;
        if (segIdx >= 1 && segIdx < dotTops.length) {
            const prevTop = dotTops[segIdx - 1];
            const currTop = dotTops[segIdx];
            top = prevTop + (currTop - prevTop) * segProgress;
        } else if (vPos.cumKm < firstKm) {
            top = dotTops[0] ?? 0;
        } else {
            top = dotTops[dotTops.length - 1] ?? 0;
        }
        positions.push({ top, color: activeColor.value, label: v.vehicleRef });
    }
    return positions;
});

const SPEED_KMH = 20;

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function snapToRoute(lat: number, lon: number, route: [number, number][]): { idx: number; cumKm: number } {
    let bestIdx = 0, bestDist = Infinity;
    for (let i = 0; i < route.length; i++) {
        const d = haversineKm(lat, lon, route[i][0], route[i][1]);
        if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    let cumKm = 0;
    for (let i = 0; i < bestIdx; i++) {
        cumKm += haversineKm(route[i][0], route[i][1], route[i + 1][0], route[i + 1][1]);
    }
    return { idx: bestIdx, cumKm };
}

const vehiclesOnActiveRoute = computed(() => {
    const idaCoords = (routeData.value?.routeIda?.coordinates ?? []) as [number, number][];
    const vueltaCoords = (routeData.value?.routeVuelta?.coordinates ?? []) as [number, number][];
    return vehicles.value.filter((v) => {
        const lat = parseFloat(v.latitude), lon = parseFloat(v.longitude);
        if (!lat || !lon) return false;
        const dActive = snapDistKm(lat, lon, activeRoute.value);
        const dOther = activeDirection.value === "ida"
            ? (vueltaCoords.length ? snapDistKm(lat, lon, vueltaCoords) : Infinity)
            : (idaCoords.length ? snapDistKm(lat, lon, idaCoords) : Infinity);
        return dActive <= dOther;
    });
});

function snapDistKm(lat: number, lon: number, route: [number, number][]): number {
    let bestDist = Infinity;
    for (let i = 0; i < route.length; i++) {
        const d = haversineKm(lat, lon, route[i][0], route[i][1]);
        if (d < bestDist) bestDist = d;
    }
    return bestDist;
}

const activeRoute = computed((): [number, number][] => {
    const r = activeDirection.value === "ida" ? routeData.value?.routeIda : routeData.value?.routeVuelta;
    return (r?.coordinates ?? []) as [number, number][];
});

const stopRoutePositions = computed((): Map<string, { idx: number; cumKm: number }> => {
    const route = activeRoute.value;
    if (!route.length || !stops.value.length) return new Map();
    const map = new Map<string, { idx: number; cumKm: number }>();
    for (const s of stops.value) {
        if (!s.coordinates) continue;
        map.set(s.code, snapToRoute(s.coordinates.latitude, s.coordinates.longitude, route));
    }
    return map;
});

function minETAForStop(stop: Stop, vehicleList: VehiclePos[]): { eta: number | null; vehicle: VehiclePos | null } {
    const route = activeRoute.value;
    const stopPos = stopRoutePositions.value.get(stop.code);
    let best: { eta: number | null; vehicle: VehiclePos | null } = { eta: null, vehicle: null };
    for (const v of vehicleList) {
        const vLat = parseFloat(v.latitude), vLon = parseFloat(v.longitude);
        if (!vLat || !vLon) continue;
        let eta: number | null = null;
        const normStopRef = v.stopPointRef ? normalizeCode(v.stopPointRef) : null;
        const normStopCode = normalizeCode(stop.code);
        if (normStopRef === normStopCode) {
            eta = 0;
        } else if (stopPos && route.length) {
            const vPos = snapToRoute(vLat, vLon, route);
            const diffKm = stopPos.cumKm - vPos.cumKm;
            if (diffKm > -0.3 && diffKm < 50) {
                eta = Math.max(1, Math.round((Math.max(0, diffKm) / SPEED_KMH) * 60));
            }
        }
        if (eta === null && (!stopPos || !route.length)) {
            if (!stop.coordinates) continue;
            const km = haversineKm(vLat, vLon, stop.coordinates.latitude, stop.coordinates.longitude);
            if (km < 50) eta = Math.max(1, Math.round((km / SPEED_KMH) * 60));
        }
        if (eta === null) continue;
        if (best.eta === null || eta < best.eta) {
            best = { eta, vehicle: v };
        }
    }
    return best;
}

function toLngLat(coords: [number, number][]): [number, number][] {
    return coords.map(([lat, lon]) => [lon, lat]);
}

const mapStops = computed(() =>
    stops.value
        .filter((s) => s.coordinates?.latitude && s.coordinates?.longitude)
        .map((s) => ({ code: s.code, name: s.name, lat: s.coordinates.latitude, lon: s.coordinates.longitude }))
);

const activeRouteCoords = computed(() => {
    const r = activeDirection.value === "ida" ? routeData.value?.routeIda : routeData.value?.routeVuelta;
    return toLngLat((r?.coordinates ?? []).slice(0, 2000) as [number, number][]);
});

const otherRouteCoords = computed(() => {
    const r = activeDirection.value === "ida" ? routeData.value?.routeVuelta : routeData.value?.routeIda;
    return toLngLat((r?.coordinates ?? []).slice(0, 2000) as [number, number][]);
});

const mapVehicles = computed(() =>
    vehiclesOnActiveRoute.value
        .map((v) => ({ vehicleRef: v.vehicleRef, lat: parseFloat(v.latitude), lon: parseFloat(v.longitude) }))
        .filter((v) => v.lat && v.lon)
);

const allMapPoints = computed<[number, number][]>(() => [
    ...mapStops.value.map((s) => [s.lon, s.lat] as [number, number]),
    ...activeRouteCoords.value,
    ...otherRouteCoords.value,
]);

function fitMap() {
    const m = lineMapRef.value?.map;
    if (!m || allMapPoints.value.length < 2) return;
    const mapH = m.getContainer()?.clientHeight || window.innerHeight * 0.55;
    const sheetTop = window.innerHeight * 0.45;
    const bottomPad = Math.max(0, Math.round(mapH - sheetTop));
    const lngs = allMapPoints.value.map((p) => p[0]);
    const lats = allMapPoints.value.map((p) => p[1]);
    const bounds: [[number, number], [number, number]] = [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
    ];
    m.fitBounds(bounds, {
        padding: { top: 30, bottom: bottomPad, left: 30, right: 30 },
        maxZoom: 14,
        duration: 0,
    });
}

watch(
    [() => lineMapRef.value?.map, allMapPoints],
    ([m, pts]) => {
        if (m && pts.length >= 2) nextTick(() => fitMap());
    },
);

function goToStop(code: string) {
    trackEvent("ver_mas_clicked", { line: route.params.code as string, stop: code });
    router.push({ path: `/paradas/${code}`, query: { line: route.params.code as string } });
}

function goToLine(lineCode: string) {
    trackEvent("other_connection_clicked", { from: code, to: lineCode });
    router.push({ path: `/lineas/${lineCode}` });
}

function scrollToStop(code: string) {
    const el = document.querySelector(`[data-stop-code="${code}"]`);
    if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (expandedStopCode.value !== code) {
        toggleStopTimes(code);
    }
}

function focusMapOnStop(code: string) {
    const stop = stops.value.find((s) => s.code === code);
    const m = lineMapRef.value?.map;
    if (!stop?.coordinates || !m) return;
    const lat = stop.coordinates.latitude;
    const lon = stop.coordinates.longitude;
    m.jumpTo({ center: [lon, lat], zoom: Math.max(m.getZoom(), 15) });
    focusedStop.value = { code, name: stop.name, lat, lon };
    setTimeout(() => {
        if (focusedStop.value?.code === code) focusedStop.value = null;
    }, 3000);
    const sheetEl = document.querySelector('[data-stop-list]');
    if (sheetEl) {
        const sheetTop = sheetEl.getBoundingClientRect().top;
        const headerH = document.querySelector('header')?.getBoundingClientRect().height ?? 56;
        const visibleCenterY = headerH + (sheetTop - headerH) / 2;
        const point = m.project([lon, lat]);
        const offset = point.y - (visibleCenterY - headerH);
        if (Math.abs(offset) > 2) m.panBy([0, offset], { duration: 350 });
    }
}

function switchDirection(dir: "ida" | "vuelta") {
    if (activeDirection.value !== dir) trackEvent("direction_switched", { line: code, to: dir });
    activeDirection.value = dir;
    nextTick(() => { setTimeout(measureStopDots, 100); });
}

function stopClickHandler(e: MouseEvent) {
    const target = (e.target as HTMLElement).closest('[data-stop-code]');
    if (target) {
        const code = target.getAttribute('data-stop-code');
        if (code) {
            e.preventDefault();
            e.stopPropagation();
            focusMapOnStop(code);
            toggleStopTimes(code);
        }
    }
}

onMounted(() => {
    document.addEventListener('click', stopClickHandler);
    window.addEventListener('resize', checkNameOverflow);
});

onUnmounted(() => {
    document.removeEventListener('click', stopClickHandler);
    window.removeEventListener('resize', checkNameOverflow);
});

async function refreshVehicles() {
    const [v, a] = await Promise.all([
        api<VehiclePos[]>(`/api/vehicles/${code}`),
        api<Alert[]>(`/api/alerts/${code}`),
    ]);
    if (v) vehicles.value = v;
    if (a) alerts.value = a;
}

onMounted(async () => {
    const [l, v, a, r] = await Promise.all([
        api<LineDetail>(`/api/lines/${code}/stops`),
        api<VehiclePos[]>(`/api/vehicles/${code}`),
        api<Alert[]>(`/api/alerts/${code}`),
        api<RouteData>(`/api/lines/${code}/route`),
    ]);
    if (l) line.value = l;
    if (v) vehicles.value = v;
    if (a) alerts.value = a;
    if (r) routeData.value = r;
    isLineFav.value = await isFavoriteLine(code);
    loading.value = false;
    trackEvent("line_detail_viewed", { line: code, company: line.value?.company || "unknown", stops: (line.value?.paradasIda?.length ?? 0) + (line.value?.paradasVuelta?.length ?? 0) });

    nextTick(() => {
        setTimeout(measureStopDots, 100);
        setTimeout(checkNameOverflow, 200);
        if (window.location.hash?.startsWith('#stop-')) {
            scrollToStop(window.location.hash.replace('#stop-', ''));
            history.replaceState(null, '', window.location.pathname);
        }
    });

    refreshInterval = setInterval(refreshVehicles, 30000);
});

watch(stops, () => nextTick(() => setTimeout(measureStopDots, 50)));
watch(line, () => nextTick(() => setTimeout(checkNameOverflow, 50)));
watch(showAlertModal, (val) => {
    if (val) trackEvent("alerts_viewed", { line: code, count: alerts.value.length });
});

onUnmounted(() => {
    removeVisibilityHandler();
    if (refreshInterval) clearInterval(refreshInterval);
    if (unsubTimes) unsubTimes();
});
</script>

<template>
    <div class="relative h-dvh overflow-y-auto no-scrollbar bg-white pb-24">
        <!-- Fixed map background -->
        <div class="fixed top-0 inset-x-0 z-0" style="height:55vh">
            <MapView
                ref="lineMapRef"
                theme="light"
                class="w-full h-full"
                :center="[-2.93, 43.26]"
                :zoom="12"
            >
                <MapRoute v-if="activeRouteCoords.length > 1" :coordinates="activeRouteCoords" :color="activeColor" :width="4" :opacity="0.8" />
                <MapRoute v-if="otherRouteCoords.length > 1" :coordinates="otherRouteCoords" :color="activeColor" :width="3" :opacity="0.3" :dash-array="[6, 8]" />

                <MapMarker
                    v-for="s in mapStops"
                    :key="s.code"
                    :longitude="s.lon"
                    :latitude="s.lat"
                    @click="scrollToStop(s.code)"
                >
                    <MarkerContent>
                        <div class="w-2 h-2 rounded-full border-2 border-white shadow-sm" :style="{ background: activeColor }"></div>
                    </MarkerContent>
                    <MarkerTooltip>{{ s.name }}</MarkerTooltip>
                </MapMarker>

                <MapMarker
                    v-for="v in mapVehicles"
                    :key="v.vehicleRef"
                    :longitude="v.lon"
                    :latitude="v.lat"
                >
                    <MarkerContent>
                        <div class="flex items-center justify-center w-7 h-7 rounded-full border-2 border-white shadow-[0_2px_8px_rgba(0,0,0,0.3)]" :style="{ background: activeColor }">
                            <span class="material-symbols-outlined text-white text-[16px]" style="font-variation-settings:'FILL' 1">directions_bus</span>
                        </div>
                    </MarkerContent>
                    <MarkerTooltip>Bus {{ v.vehicleRef }}</MarkerTooltip>
                </MapMarker>

                <MapPopup
                    v-if="focusedStop"
                    :longitude="focusedStop.lon"
                    :latitude="focusedStop.lat"
                    :close-button="true"
                    @close="focusedStop = null"
                >
                    <p class="text-sm font-semibold">{{ focusedStop.name }}</p>
                </MapPopup>
            </MapView>
            <div class="pointer-events-none absolute bottom-0 inset-x-0 h-16 bg-gradient-to-b from-transparent to-white/90 z-10"></div>
        </div>

        <!-- Header (sticky at top) -->
        <header class="sticky top-0 inset-x-0 z-20 flex items-center justify-between px-4 pt-3 md:pt-4 pb-3 bg-white/95 backdrop-blur-md border-b border-slate-100">
            <button @click="router.back()" class="w-10 h-10 flex items-center justify-center text-primary active:scale-95 transition-transform rounded-full hover:bg-slate-100">
                <span class="material-symbols-outlined text-[24px]">arrow_back</span>
            </button>
            <div class="flex-1 text-center">
                <h1 class="text-lg font-extrabold tracking-tight text-slate-900">{{ t('lineDetail.title') }}</h1>
            </div>
            <div class="flex items-center gap-1">
                <button v-if="alerts.length" @click="showAlertModal = true" class="w-10 h-10 flex items-center justify-center text-amber-500 active:scale-95 transition-transform rounded-full hover:bg-slate-100">
                    <span class="material-symbols-outlined text-[24px]" style="font-variation-settings:'FILL' 1">warning</span>
                </button>
                <button @click="shareUrl(`/lineas/${code}`)" class="w-10 h-10 flex items-center justify-center text-slate-400 active:scale-95 transition-transform rounded-full hover:bg-slate-100">
                    <span class="material-symbols-outlined text-[24px]">share</span>
                </button>
                <button @click="toggleLineFav" class="w-10 h-10 flex items-center justify-center active:scale-95 transition-transform rounded-full hover:bg-slate-100" :class="isLineFav ? 'text-rose-500' : 'text-slate-300'">
                    <span class="material-symbols-outlined text-[24px]" :class="isLineFav ? 'icon-filled' : ''">favorite</span>
                </button>
            </div>
        </header>

        <!-- Alert modal -->
        <Teleport to="body">
            <div v-if="showAlertModal" class="fixed inset-0 z-50 flex items-center justify-center bg-black/40" @click="showAlertModal = false">
                <div class="mx-4 w-full max-w-md bg-white rounded-2xl p-6 shadow-xl" @click.stop>
                    <div class="flex items-center gap-3 mb-4">
                        <span class="material-symbols-outlined text-amber-500 text-[28px]">warning</span>
                        <h2 class="text-lg font-extrabold text-slate-900">{{ t('lineDetail.alerts') }}</h2>
                    </div>
                    <div class="space-y-3 max-h-60 overflow-y-auto">
                        <div v-for="a in alerts" :key="a.descriptionEs || a.description" class="p-3 bg-amber-50 border border-amber-200 rounded-xl text-sm">
                            <p class="text-amber-900 whitespace-pre-line">{{ a.description || a.descriptionEs }}</p>
                        </div>
                    </div>
                    <button @click="showAlertModal = false" class="mt-4 w-full rounded-xl bg-slate-900 py-3 text-sm font-bold text-white active:scale-95 transition-transform">
                        {{ t('common.close') }}
                    </button>
                </div>
            </div>
        </Teleport>

        <!-- Scrollable sheet -->
        <div class="relative z-10 mt-[45vh]">
            <section class="rounded-t-3xl bg-white shadow-[0_-8px_24px_-8px_rgba(15,23,42,0.15)] min-h-[65vh]">
                <!-- Handle -->
                <div class="pt-2.5 pb-1 flex justify-center">
                    <span class="h-1.5 w-10 rounded-full bg-slate-200" />
                </div>

                <div class="px-4 pb-3 border-b border-slate-100">
                    <div class="flex items-center justify-between mb-3">
                        <div class="flex items-center gap-3 flex-1 min-w-0">
                            <div class="font-black text-lg px-3 py-1 rounded-lg text-white shrink-0" :style="{ backgroundColor: loading ? '#cbd5e1' : activeColor }">{{ code }}</div>
                            <div v-if="loading" class="h-5 w-44 rounded bg-slate-200 animate-pulse"></div>
                            <div v-else ref="nameWrapper" class="overflow-hidden whitespace-nowrap relative min-w-0" :class="nameOverflows ? 'marquee-fade' : ''">
                                <div class="flex" :class="nameOverflows ? 'marquee' : ''">
                                    <div class="marquee-track shrink-0">
                                        <div ref="nameText" class="font-bold text-base">{{ line?.name ?? code }}</div>
                                    </div>
                                    <div v-if="nameOverflows" class="marquee-track shrink-0" aria-hidden="true">
                                        <div class="font-bold text-base">{{ line?.name ?? code }}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="bg-slate-50 p-1 rounded-xl flex">
                        <div v-if="loading" class="flex-1 flex gap-1">
                            <div class="flex-1 rounded-lg py-2 bg-slate-200 animate-pulse"></div>
                            <div class="flex-1 rounded-lg py-2 bg-slate-200 animate-pulse"></div>
                        </div>
                        <template v-else>
                            <button @click="switchDirection('ida')" :class="['flex-1 rounded-lg py-2 text-sm font-bold transition-all', activeDirection === 'ida' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500']">
                                {{ t('common.towards') }} {{ destination || "Ida" }}
                            </button>
                            <button @click="switchDirection('vuelta')" :class="['flex-1 rounded-lg py-2 text-sm font-bold transition-all', activeDirection === 'vuelta' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500']">
                                {{ t('common.towards') }} {{ origin || "Vuelta" }}
                            </button>
                        </template>
                    </div>
                </div>

                <div data-stop-list class="px-4 py-2">
                    <div class="relative">
                        <!-- Loading skeleton -->
                        <div v-if="loading" class="flex flex-col gap-4 py-4">
                            <div v-for="i in 6" :key="i" class="flex items-start gap-4 py-2 animate-pulse">
                                <div class="w-8 h-8 rounded-full bg-slate-200 shrink-0 mt-0.5"></div>
                                <div class="flex-1">
                                    <div class="h-4 w-48 rounded bg-slate-200 mb-2"></div>
                                    <div class="h-3 w-32 rounded bg-slate-100"></div>
                                </div>
                            </div>
                        </div>
                        <div v-else-if="stops.length === 0" class="flex flex-col items-center py-10 text-slate-400">
                            <span class="material-symbols-outlined text-4xl mb-3">route</span>
                            <p class="text-base font-medium">{{ t('lineDetail.noStops') }}</p>
                        </div>

                        <div v-if="liveBusesEnabled" v-for="vp in vehiclePositions" :key="vp.label" v-memo="[vp.top, vp.color]" class="absolute z-20" :style="{ left: '6px', top: vp.top + 'px', transition: 'top 1.5s ease' }">
                            <div class="relative flex items-center justify-center w-5 h-5 rounded-full shadow-md border-2 border-white bus-live" :style="{ backgroundColor: vp.color, '--bus-color': vp.color }">
                                <span class="material-symbols-outlined text-white text-[14px]" style="font-variation-settings:'FILL' 1">directions_bus</span>
                            </div>
                        </div>

                        <div v-for="(stop, i) in stops" :key="stop.code" v-memo="[stop.code, etas.get(stop.code)?.eta, stopIndicesWithVehicles.has(i), expandedStopCode === stop.code, expandedStopCode === stop.code ? timesLoading : false, expandedStopCode === stop.code ? stopTimes.length : false]" class="relative">
                            <div v-if="i < stops.length - 1" class="absolute left-[15px] top-[24px] bottom-[-24px] w-[2px]" :style="{ backgroundColor: stopIndicesWithVehicles.has(i) ? activeColor : '#e0e3e5' }"></div>
                            <div :data-stop-code="stop.code" class="flex items-start gap-4 py-3 cursor-pointer">

                                <div :class="['relative z-10 w-8 h-8 rounded-full flex items-center justify-center border-2 mt-0.5 flex-shrink-0 stop-dot',
                                    stopIndicesWithVehicles.has(i) ? 'bg-primary border-white shadow-sm' : 'bg-white border-slate-300'
                                ]">
                                    <span v-if="i === 0 || i === stops.length - 1" class="material-symbols-outlined text-slate-400 text-[16px]">location_on</span>
                                    <span v-else class="w-2.5 h-2.5 rounded-full" :class="stopIndicesWithVehicles.has(i) ? 'bg-white' : 'bg-slate-300'"></span>
                                </div>
                                <div class="flex-1 pb-1 min-w-0">
                                    <div class="flex items-baseline justify-between gap-2">
                                        <h3 :class="['text-base font-bold leading-tight truncate', stopIndicesWithVehicles.has(i) ? 'text-primary' : 'text-slate-900']">
                                            {{ stop.name }}
                                            <span v-if="i === 0" class="text-slate-500 text-xs font-medium ml-1">({{ t('lineDetail.origin') }})</span>
                                            <span v-if="i === stops.length - 1" class="text-slate-500 text-xs font-medium ml-1">({{ t('lineDetail.destination') }})</span>
                                        </h3>
                                    </div>
                                    <div class="flex items-center justify-between mt-1">
                                    <template v-if="liveBusesEnabled && stopIndicesWithVehicles.has(i)">
                                        <span class="text-sm font-bold text-green-600">{{ t('lineDetail.arriving') }}</span>
                                    </template>
                                    <template v-else-if="i === 0">
                                        <span class="text-sm text-slate-500">{{ t('lineDetail.departure') }}</span>
                                    </template>
                                    <template v-else-if="liveBusesEnabled">
                                        <span class="text-sm font-bold text-primary">
                                            {{ etas.get(stop.code)?.eta ?? "" }}<span v-if="etas.get(stop.code)?.eta != null"> {{ t('common.min') }}</span>
                                        </span>
                                    </template>
                                    </div>
                                </div>
                            </div>
                            <div v-if="expandedStopCode === stop.code" class="overflow-hidden">
                                <div class="ml-12">
                                    <!-- BOTÓN AVÍSAME COMENTADO (sistema de push intacto)
                                    <div class="flex items-center justify-between mb-2">
                                        <ArrivalAlertButton :stop-code="stop.code" :line="code" :company="line?.company" :destination="destination" />
                                    </div>
                                    -->
                                    <!-- Loading skeleton -->
                                    <div v-if="timesLoading" class="bg-white rounded-2xl border border-slate-200/60 p-4 animate-pulse">
                                        <div class="flex items-center justify-between">
                                            <div class="flex items-center gap-3">
                                                <div class="w-16 h-9 rounded-lg bg-slate-200"></div>
                                                <div>
                                                    <div class="h-3 w-20 rounded bg-slate-200 mb-1.5"></div>
                                                    <div class="h-4 w-36 rounded bg-slate-200"></div>
                                                </div>
                                            </div>
                                            <div class="text-right">
                                                <div class="h-7 w-16 rounded bg-slate-200 mb-1"></div>
                                                <div class="h-3 w-12 rounded bg-slate-200"></div>
                                            </div>
                                        </div>
                                        <!-- Otras conexiones skeleton -->
                                        <div class="mt-4 space-y-3">
                                            <div class="h-3 w-32 rounded bg-slate-200 mx-1"></div>
                                            <div v-for="i in 2" :key="i" class="h-14 bg-slate-100 rounded-xl"></div>
                                        </div>
                                        <!-- Ver más skeleton -->
                                        <div class="text-center py-1 mt-2">
                                            <div class="inline-flex h-8 w-24 items-center justify-center rounded-lg bg-slate-200"></div>
                                        </div>
                                    </div>
                                    <!-- No data -->
                                    <div v-else-if="!stopTimes.length" class="text-sm text-slate-500 text-center py-2">{{ t('lineDetail.noTimes') }}</div>
                                    <!-- Times data -->
                                    <div v-else class="space-y-3">
                                        <!-- Main Line Feature Card -->
                                        <div v-if="mainTimes.length" class="bg-slate-100 rounded-2xl p-4 shadow-[0_4px_16px_rgba(0,0,0,0.04)]">
                                            <div v-for="(tm, i) in mainTimes" :key="tm.line + tm.destiny">
                                                <div v-if="i > 0" class="h-px bg-slate-200 my-3"></div>
                                                <div class="flex items-center justify-between">
                                                    <div class="flex items-center gap-3 min-w-0 flex-1">
                                                        <div class="px-3 py-1.5 rounded-lg flex items-center justify-center text-white font-black text-sm shrink-0" :style="{ backgroundColor: activeColor }">
                                                            {{ tm.line }}
                                                        </div>
                                                        <div class="min-w-0">
                                                            <p class="text-[10px] font-bold text-slate-500 uppercase tracking-wide">{{ t('lineDetail.nextBus') }}</p>
                                                            <p class="text-sm font-bold text-slate-900 truncate">{{ tm.destiny }}</p>
                                                        </div>
                                                    </div>
                                                    <div class="text-center shrink-0 ml-3">
                                                        <div class="flex items-baseline gap-1 leading-none">
                                                            <template v-if="tm.minutes[0] <= 0">
                                                                <span class="text-lg font-black text-green-600">{{ t('common.now') }}</span>
                                                            </template>
                                                            <template v-else-if="tm.minutes[0] > 70">
                                                                <span class="text-lg font-black text-slate-900">{{ fmtMin(tm.minutes[0]) }}</span>
                                                            </template>
<template v-else>
                                                                 <div class="odometer-container flex relative pr-1.5">
                                                                     <div class="text-2xl font-black leading-none">
                                                                         <OdometerNumber :value="tm.minutes[0]" :duration="600" />
                                                                     </div>
<div class="absolute -top-1 right-0 text-slate-900 flex items-center justify-center pointer-events-none" style="transform:rotate(45deg)">
                                                                            <AnimatedWaveIcon />
                                                                        </div>
                                                                    </div>
                                                                    <span v-if="tm.minutes[1] > 0" class="text-slate-400 text-sm font-bold">,</span>
                                                                </template>
<template v-if="tm.minutes[1] > 0 && tm.minutes[0] > 0">
                                                                    <div class="odometer-container flex relative pr-1.5">
                                                                        <div class="text-xl font-black leading-none">
                                                                            <OdometerNumber :value="tm.minutes[1]" :duration="600" />
                                                                        </div>
                                                                        <div class="absolute -top-1 right-0 text-slate-900 flex items-center justify-center pointer-events-none" style="transform:rotate(45deg)">
                                                                            <AnimatedWaveIcon />
                                                                        </div>
                                                                    </div>
                                                                </template>
                                                            </div>
                                                        <div class="text-[10px] font-semibold text-slate-500 leading-tight mt-0.5">{{ t('common.min') }}</div>
                                                    </div>
                                                </div>
                                                <!-- Siguiente row commented out — both times shown inline above -->
                                            </div>
                                        </div>
                                        <!-- Connecting Lines Section -->
                                        <div v-if="otherTimes.length">
                                            <p class="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-2 px-1">{{ t('lineDetail.otherConnections') }}</p>
                                            <div class="space-y-2">
                                                <div v-for="to in otherTimes" :key="to.line + to.destiny" @click.stop="goToLine(to.line)" class="flex items-center justify-between py-2.5 px-3 bg-slate-100 rounded-xl active:scale-[0.98] transition-all cursor-pointer">
                                                    <div class="flex items-center gap-3 min-w-0 flex-1">
                                                        <div class="px-2.5 py-1 rounded flex items-center justify-center text-white text-xs font-black shrink-0" :style="{ backgroundColor: getLineColor(to.line) }">
                                                            {{ to.line }}
                                                        </div>
                                                        <div class="min-w-0">
                                                            <p class="text-sm font-bold text-slate-900 truncate">{{ to.destiny }}</p>
                                                        </div>
                                                    </div>
                                                    <div class="text-center shrink-0 ml-2 min-w-[44px]">
<div v-if="to.minutes[0] <= 0" class="text-sm font-black text-green-600 leading-none">{{ t('common.now') }}</div>
                                                         <template v-else>
                                                             <div class="flex items-baseline gap-0.5 leading-none justify-center">
                                                                 <template v-if="to.minutes[0] > 70">
                                                                     <span class="text-sm font-black text-slate-900">{{ fmtMin(to.minutes[0]) }}</span>
                                                                 </template>
                                                                 <template v-else>
                                                                      <div class="odometer-container flex relative pr-1.5">
                                                                          <div class="text-sm font-black leading-none">
                                                                              <OdometerNumber :value="to.minutes[0]" :duration="600" />
                                                                          </div>
<div class="absolute -top-1 right-0 text-slate-900 flex items-center justify-center pointer-events-none" style="transform:rotate(45deg)">
                                                                               <AnimatedWaveIcon />
                                                                           </div>
                                                                       </div>
                                                                   </template>
                                                                   <template v-if="to.minutes[1] > 0">
                                                                       <span class="text-slate-400 text-xs font-bold">,</span>
                                                                       <div class="odometer-container flex relative pr-1.5">
                                                                           <div class="text-xs font-black leading-none">
                                                                               <OdometerNumber :value="to.minutes[1]" :duration="600" />
                                                                           </div>
                                                                           <div class="absolute -top-1 right-0 text-slate-900 flex items-center justify-center pointer-events-none" style="transform:rotate(45deg)">
                                                                               <AnimatedWaveIcon />
                                                                           </div>
                                                                      </div>
                                                                  </template>
                                                             </div>
                                                         </template>
                                                         <div class="text-[9px] font-semibold text-slate-500 leading-tight mt-0.5">{{ t('common.min') }}</div>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                        <!-- View more link -->
                                        <div class="text-center py-1">
                                            <button @click.stop="goToStop(stop.code)" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary/10 text-primary font-semibold text-xs active:scale-95 transition-all cursor-pointer">
                                                {{ t('lineDetail.viewMore') }}
                                                <span class="material-symbols-outlined text-[16px]">chevron_right</span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="border-t border-slate-100 bg-white px-4 py-3 text-center text-xs text-slate-400">
                    {{ vehicles.length ? vehiclesFooter : t('lineDetail.noRealTime') }}
                </div>
            </section>
        </div>
    </div>
</template>

<style scoped>
.marquee {
    width: max-content;
    animation: marquee-scroll 8s linear infinite;
}
.marquee-track {
    display: flex;
    gap: 0;
    padding-right: 32px;
}
.marquee-item {
    white-space: nowrap;
}
.marquee-fade {
    position: relative;
}
.marquee-fade::before,
.marquee-fade::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    width: 30px;
    z-index: 2;
    pointer-events: none;
}
.marquee-fade::before {
    left: 0;
    background: linear-gradient(90deg, white, transparent);
}
.marquee-fade::after {
    right: 0;
    background: linear-gradient(-90deg, white, transparent);
}
@keyframes marquee-scroll {
    0% { transform: translateX(0); }
    100% { transform: translateX(-50%); }
}

.bus-live::after {
    content: '';
    position: absolute;
    inset: -4px;
    border-radius: 50%;
    border: 2px solid var(--bus-color, #6366f1);
    animation: bus-ripple 2s cubic-bezier(0.215, 0.61, 0.355, 1) infinite;
    pointer-events: none;
}
@keyframes bus-ripple {
    0% { transform: scale(0.8); opacity: 0.6; }
    100% { transform: scale(2.5); opacity: 0; }
}
</style>
