<script setup lang="ts">
import { api, type VehiclePos, type Line } from "../api";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useWebSocket } from "../../composables/useWebSocket";
import OdometerNumber from "../../components/ui/OdometerNumber.vue";
import { ArrowRightCircle } from "lucide-vue-next";
import { getLineColor } from "../../lib/line-colors";

const vehicles = ref<VehiclePos[]>([]);
const linesMap = ref<Record<string, string>>({});
type NearbyLineEntry = { direction: string; destination: string; stop: { code: string; name: string; distance: number; latitude: number; longitude: number; company?: string }; times: Array<{ minutes: number[]; destiny: string; line: string }> | null; timesLoading: boolean };
const nearbyLines = ref<Array<{ line: string; displayCode: string; lineName: string; displayName: string; entries: NearbyLineEntry[] }>>([]);
const userLocation = ref<{ lat: number; lon: number } | null>(null);
const locationError = ref<string | null>(null);
const cleanupFns: Array<() => void> = [];
const carouselIdx = ref<Record<string, number>>({});
const searchQuery = ref("");
const marqueeOverflows = ref(new Set<string>());
const nameRefs = new Map<string, HTMLElement>();

function checkMarquee(el: any, lineCode: string) {
    if (!el) return;
    nameRefs.set(lineCode, el);
    requestAnimationFrame(() => {
        if (el.scrollWidth > el.clientWidth) {
            marqueeOverflows.value = new Set([...marqueeOverflows.value, lineCode]);
        }
    });
}

const filteredLines = computed(() => {
    const q = searchQuery.value.toLowerCase().trim();
    if (!q) return nearbyLines.value;
    return nearbyLines.value.filter((nl) => {
        if (nl.line.toLowerCase().includes(q)) return true;
        if (nl.lineName.toLowerCase().includes(q)) return true;
        return nl.entries.some((e) =>
            e.destination.toLowerCase().includes(q) ||
            e.stop.name.toLowerCase().includes(q) ||
            e.stop.code.includes(q)
        );
    });
});

let map: L.Map | null = null;
let userMarker: L.Marker | null = null;
let stopMarkers: L.Marker[] = [];
let vehicleMarkers: L.Marker[] = [];
let focusTooltip: L.Tooltip | null = null;

function timeAgo(iso: string): string {
    const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function initMap(center: [number, number]) {
    if (map) map.remove();
    map = L.map("home-map", { center, zoom: 15, zoomControl: false, attributionControl: false, zoomSnap: 0.5 });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map);

    const userIcon = L.divIcon({
        html: '<div class="relative flex items-center justify-center size-6"><div class="absolute inset-0 rounded-full bg-primary/30 animate-ping"></div><div class="relative size-3.5 bg-primary border-2 border-white rounded-full shadow-md"></div></div>',
        className: "", iconSize: [24, 24], iconAnchor: [12, 12],
    });
    userMarker = L.marker(center, { icon: userIcon, zIndexOffset: 1000 }).addTo(map).bindTooltip("Tu ubicación", { className: "user-location-tooltip" });

    // Center user location accounting for bottom sheet covering ~55% of screen
    setTimeout(() => {
        const vh = window.innerHeight;
        const headerH = 56;
        const sheetH = vh * 0.55;
        const visibleCenterY = headerH + (vh - headerH - sheetH) / 2;
        const pt = map!.latLngToContainerPoint(L.latLng(center));
        const offset = pt.y - (visibleCenterY - headerH);
        map!.panBy([0, offset], { animate: true, duration: 0.4 });
    }, 300);

    const companyColors: Record<string, string> = { bizkaibus: "#33995F", kbus: "#DC2626", bilbobus: "#2563EB" };

    function stopIcon(company?: string) {
        const color = companyColors[company || ""] || "#6B7280";
        return L.divIcon({
            html: `<div style="display:flex;align-items:center;justify-content:center;width:22px;height:22px;background:white;border:2px solid ${color};border-radius:4px;box-shadow:0 1px 4px rgba(0,0,0,0.2)"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="14" rx="2" ry="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="3" x2="9" y2="17"/><line x1="15" y1="3" x2="15" y2="17"/><circle cx="7" cy="19" r="1"/><circle cx="17" cy="19" r="1"/></svg></div>`,
            className: "", iconSize: [22, 22], iconAnchor: [11, 11],
        });
    }

    async function updateNearbyStops() {
        if (!map) return;
        const bounds = map.getBounds();
        const c = bounds.getCenter();
        const ne = bounds.getNorthEast();
        const radius = Math.max(0.5, haversineKm(c.lat, c.lng, ne.lat, ne.lng));

        // Map markers
        const stops = await api<Array<{ code: string; name: string; latitude: number; longitude: number; distance: number; company?: string }>>(`/api/stops-nearby?lat=${c.lat}&lon=${c.lng}&radius=${radius}`);
        stopMarkers.forEach((m) => { map?.removeLayer(m); });
        stopMarkers = [];
        if (stops) {
            for (const s of stops.slice(0, 80)) {
                const m = L.marker([s.latitude, s.longitude], { icon: stopIcon((s as any).company) }).addTo(map!);
                m.bindTooltip(s.name, { direction: "top", className: "stop-tooltip" });
                m.on("click", () => router.push("/paradas/" + s.code));
                stopMarkers.push(m);
            }
        }

        // Nearby lines list
        const data = await api<Array<{ line: string; displayCode: string; lineName: string; displayName: string; entries: { direction: string; destination: string; stop: { code: string; name: string; distance: number; latitude: number; longitude: number; company?: string } }[] }>>(`/api/lines-nearby?lat=${c.lat}&lon=${c.lng}&radius=${radius}`);
        if (!data) return;
        nearbyLines.value = data.map((l) => ({
            ...l,
            entries: l.entries.map((e) => ({ ...e, times: null, timesLoading: true })),
        }));

        const { fetchTimesWithFallback } = useWebSocket();
        const timesFetched = new Set<string>();
        for (const nl of nearbyLines.value) {
            for (const entry of nl.entries) {
                if (timesFetched.has(entry.stop.code)) continue;
                timesFetched.add(entry.stop.code);
                const unsub = fetchTimesWithFallback(entry.stop.code, (data: any) => {
                    for (const nl2 of nearbyLines.value) {
                        for (const e of nl2.entries) {
                            if (e.stop.code === entry.stop.code) {
                                e.times = data as Array<{ minutes: number[]; destiny: string; line: string }>;
                                e.timesLoading = false;
                            }
                        }
                    }
                });
                cleanupFns.push(unsub);
            }
        }
    }

    updateNearbyStops();
    map.on("moveend", updateNearbyStops);

    // Vehicles
    api<VehiclePos[]>("/api/vehicles").then((v) => {
        if (v) {
            vehicles.value = v.slice(0, 30);
            for (const veh of v.slice(0, 30)) {
                const lat = parseFloat(veh.latitude);
                const lon = parseFloat(veh.longitude);
                if (lat && lon) {
                    const color = getLineColor(veh.lineCode);
                    const customIcon = L.divIcon({
                        html: `<div style="display:flex;align-items:center;justify-content:center;width:24px;height:24px;background:${color};border-radius:4px;border:2px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3)"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="white" stroke="white" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="14" rx="2" ry="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="3" x2="9" y2="17"/><line x1="15" y1="3" x2="15" y2="17"/><circle cx="7" cy="19" r="1" fill="white" stroke="none"/><circle cx="17" cy="19" r="1" fill="white" stroke="none"/></svg></div>`,
                        className: "", iconSize: [24, 24], iconAnchor: [12, 12],
                    });
                    const m = L.marker([lat, lon], { icon: customIcon }).addTo(map!);
                    m.bindTooltip(`Bus ${veh.vehicleRef} · ${veh.lineCode || ""}`, { className: "bus-tooltip" });
                    m.on("click", () => { router.push("/lineas/" + veh.lineCode); });
                    vehicleMarkers.push(m);
                }
            }
        }
    });

    api<Line[]>("/api/lines").then((l) => {
        if (l) for (const line of l) linesMap.value[line.code] = line.description;
    });
}

const router = useRouter();
function onCarouselTouchStart(e: TouchEvent, nl: { line: string; entries: NearbyLineEntry[] }) {
    (e.currentTarget as any)._swipeStartX = e.touches[0].clientX;
    (e.currentTarget as any)._swipeStartY = e.touches[0].clientY;
}

function onCarouselTouchEnd(e: TouchEvent, nl: { line: string; entries: NearbyLineEntry[] }) {
    const el = e.currentTarget as HTMLElement;
    const startX = (el as any)._swipeStartX ?? 0;
    const startY = (el as any)._swipeStartY ?? 0;
    const dx = startX - e.changedTouches[0].clientX;
    const dy = Math.abs(startY - e.changedTouches[0].clientY);
    if (Math.abs(dx) < 30 || Math.abs(dx) < dy) return;
    e.preventDefault();
    e.stopPropagation();
    const cur = carouselIdx.value[nl.line] ?? 0;
    const next = dx > 0 ? Math.min(cur + 1, nl.entries.length - 1) : Math.max(cur - 1, 0);
    if (next === cur) return;
    carouselIdx.value[nl.line] = next;
    const entry = nl.entries[next];
    if (entry && focusTooltip) map?.removeLayer(focusTooltip);
    if (entry) focusTooltip = L.tooltip({ permanent: true, direction: 'top', offset: L.point(0, -10), className: 'stop-focus-tooltip' }).setLatLng(L.latLng(entry.stop.latitude, entry.stop.longitude)).setContent(entry.stop.name).addTo(map);
}

function onCarouselWheel(e: WheelEvent, nl: { line: string; entries: NearbyLineEntry[] }) {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    e.stopPropagation();
    const cur = carouselIdx.value[nl.line] ?? 0;
    const next = e.deltaX > 0 ? Math.min(cur + 1, nl.entries.length - 1) : Math.max(cur - 1, 0);
    if (next === cur) return;
    carouselIdx.value[nl.line] = next;
    const entry = nl.entries[next];
    if (entry && focusTooltip) map?.removeLayer(focusTooltip);
    if (entry) focusTooltip = L.tooltip({ permanent: true, direction: 'top', offset: L.point(0, -10), className: 'stop-focus-tooltip' }).setLatLng(L.latLng(entry.stop.latitude, entry.stop.longitude)).setContent(entry.stop.name).addTo(map);
}

function focusStop(lat: number, lon: number, name: string) {
    if (!map) return;
    const latlng = L.latLng(lat, lon);
    if (focusTooltip) map.removeLayer(focusTooltip);
    focusTooltip = L.tooltip({ permanent: true, direction: "top", offset: L.point(0, -10), className: "stop-focus-tooltip" })
        .setLatLng(latlng)
        .setContent(name)
        .addTo(map);
}

function requestLocation() {
    if (!navigator.geolocation) { locationError.value = "Geolocalización no disponible"; return; }
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            const { latitude, longitude } = pos.coords;
            userLocation.value = { lat: latitude, lon: longitude };
            initMap([latitude, longitude]);
        },
        (err) => {
            locationError.value = "No se pudo obtener la ubicación";
            initMap([43.26, -2.93]);
        },
        { enableHighAccuracy: true, timeout: 10000 },
    );
}

onMounted(() => {
    requestLocation();
});
onUnmounted(() => {
    for (const fn of cleanupFns) fn();
});
</script>

<template>
    <div class="relative w-full h-full overflow-y-auto no-scrollbar">
        <div id="home-map" class="fixed inset-0 z-0"></div>

        <div class="fixed top-14 right-4 flex flex-col gap-3 z-5">
            <button @click="requestLocation" class="size-10 bg-white/95 backdrop-blur-md rounded-xl flex items-center justify-center text-gray-700 shadow-lg border border-gray-100 active:scale-95 transition-transform">
                <span class="material-symbols-outlined text-xl">my_location</span>
            </button>
        </div>

        <div class="fixed top-14 left-4 z-5">
            <router-link to="/lineas" class="size-10 bg-white/95 backdrop-blur-md rounded-xl flex items-center justify-center text-gray-700 shadow-lg border border-gray-100 active:scale-95 transition-transform">
                <span class="material-symbols-outlined text-xl">search</span>
            </router-link>
        </div>

        <div class="min-h-screen pointer-events-none">
            <div class="h-[45vh]"></div>
            <div class="relative z-10 rounded-t-3xl pointer-events-auto">
                <div class="sticky top-0 z-10 px-5 pt-2 pb-0 rounded-t-3xl">
                    <div class="relative group">
                        <div class="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none text-gray-400">
                            <span class="material-symbols-outlined text-[22px]">search</span>
                        </div>
                        <input v-model="searchQuery" class="block w-full p-3.5 pl-11 text-base text-gray-900 border border-transparent rounded-none bg-gray-100 focus:ring-primary focus:bg-white focus:border-gray-200 transition-all placeholder-gray-500" placeholder="Buscar parada, línea o destino..." type="text" />
                    </div>
                </div>

                <div class="pb-[60px]">
                    <div class="flex flex-col">
                        <div v-for="nl in filteredLines" :key="nl.line" @click="() => { const idx = carouselIdx[nl.line] ?? 0; const entry = nl.entries[idx]; if (entry) { const latlng = L.latLng(entry.stop.latitude, entry.stop.longitude); if (focusTooltip) map?.removeLayer(focusTooltip); focusTooltip = L.tooltip({ permanent: true, direction: 'top', offset: L.point(0, -10), className: 'stop-focus-tooltip' }).setLatLng(latlng).setContent(entry.stop.name).addTo(map); } }" class="relative shadow-sm active:scale-[0.98] transition-transform cursor-pointer" :style="{ backgroundColor: getLineColor(nl.line) }">
                            <div @touchstart="(e) => onCarouselTouchStart(e, nl)" @touchend="(e) => onCarouselTouchEnd(e, nl)" @wheel="(e) => onCarouselWheel(e, nl)" data-carousel class="relative overflow-hidden">
                                <div class="flex transition-transform duration-300 ease-out" :style="{ transform: `translateX(-${(carouselIdx[nl.line] ?? 0) * 100}%)` }">
                                    <div v-for="entry in nl.entries" :key="entry.direction" class="w-full flex-shrink-0">
                                        <div class="px-4 py-3 flex items-center justify-between">
                                            <div class="min-w-0 flex-1">
                                                <div class="text-white font-black text-[32px] leading-none">{{ nl.displayCode }}</div>
                                        <div class="flex items-center gap-1 mt-0.5 text-white/80 text-sm min-w-0">
                                            <ArrowRightCircle :size="16" class="shrink-0" />
                                            <div :ref="(el) => checkMarquee(el, nl.line)" class="overflow-hidden whitespace-nowrap relative min-w-0" :class="marqueeOverflows.has(nl.line) ? 'marquee-fade' : ''">
                                                <div class="flex" :class="marqueeOverflows.has(nl.line) ? 'marquee' : ''">
                                                    <div class="marquee-track shrink-0">
                                                        <span class="marquee-item text-sm">{{ nl.displayName }}</span>
                                                    </div>
                                                    <div v-if="marqueeOverflows.has(nl.line)" class="marquee-track shrink-0" aria-hidden="true">
                                                        <span class="marquee-item text-sm">{{ nl.displayName }}</span>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                                <div class="text-white/60 text-xs mt-0.5 truncate">{{ entry.stop.name }} · {{ entry.stop.distance < 1 ? Math.round(entry.stop.distance * 1000) + 'm' : entry.stop.distance.toFixed(1) + 'km' }} · {{ entry.stop.company?.charAt(0).toUpperCase() + entry.stop.company?.slice(1) }}</div>
                                            </div>
                                        <div class="flex-shrink-0 ml-3 text-center min-w-[48px] self-center">
                                            <phantom-ui :loading="entry.timesLoading">
                                                <div v-if="entry.times?.length" class="text-white flex flex-col items-center">
                                                    <div class="flex items-baseline gap-1">
                                                        <div class="odometer-container flex relative pr-1.5">
                                                            <div class="text-2xl font-black leading-none">
                                                                <OdometerNumber :value="entry.times[0].minutes[0]" :duration="600" />
                                                            </div>
                                                            <div class="absolute -top-1 right-0 text-white flex items-center justify-center pointer-events-none" style="transform:rotate(45deg)">
                                                                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round">
                                                                    <path class="animate-arc-inner" d="M 8 13 A 5 5 0 0 1 16 13" />
                                                                    <path class="animate-arc-outer" d="M 4 8 A 11 11 0 0 1 20 8" />
                                                                </svg>
                                                            </div>
                                                        </div>
                                                        <template v-if="entry.times[0].minutes[1] > 0">
                                                            <span class="text-white/50 text-xs font-bold">,</span>
                                                            <div class="text-sm font-bold leading-none">
                                                                <OdometerNumber :value="entry.times[0].minutes[1]" :duration="600" />
                                                            </div>
                                                        </template>
                                                    </div>
                                                    <div class="text-[10px] text-white/70 font-semibold leading-tight">minutos</div>
                                                </div>
                                                <div v-else class="text-white/50 text-xs">--</div>
                                            </phantom-ui>
                                        </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div v-if="nl.entries.length > 1" class="absolute bottom-1 left-0 right-0 flex justify-center gap-1.5 pointer-events-none">
                                <span v-for="(_, ei2) in nl.entries" :key="ei2" class="size-1.5 rounded-full" :class="ei2 === (carouselIdx[nl.line] ?? 0) ? 'bg-white' : 'bg-white/40'"></span>
                            </div>
                        </div>

                <div v-if="filteredLines.length === 0" class="flex flex-col items-center py-16 text-gray-400">
                    <span class="material-symbols-outlined text-5xl mb-3">search</span>
                    <p class="text-base font-medium text-gray-500">{{ searchQuery ? "Sin resultados" : (locationError || "Buscando líneas cercanas...") }}</p>
                </div>
            </div>
        </div>
        </div>
    </div>
    </div>
</template>

<style scoped>
#home-map { width: 100%; height: 100%; }
:deep(.stop-tooltip) { font-size: 11px; font-weight: 600; padding: 3px 8px; border: none; border-radius: 8px; background: rgba(255,255,255,0.95); box-shadow: 0 1px 4px rgba(0,0,0,0.15); }
@keyframes waveInnerPulse { 0%,100% { opacity: 0.25; } 30%,70% { opacity: 1; } }
@keyframes waveOuterPulse { 0%,100% { opacity: 0.25; } 50%,90% { opacity: 1; } }
:deep(.animate-arc-inner) { animation: waveInnerPulse 1.8s infinite ease-in-out; }
:deep(.animate-arc-outer) { animation: waveOuterPulse 1.8s infinite ease-in-out; }
:deep(.bus-tooltip) { font-size: 11px; font-weight: 700; padding: 3px 8px; border: none; border-radius: 8px; background: rgba(255,255,255,0.95); box-shadow: 0 2px 8px rgba(0,0,0,0.2); }
:deep(.stop-focus-tooltip) { font-size: 12px; font-weight: 700; padding: 4px 10px; border: none; border-radius: 8px; background: rgba(0,0,0,0.8); color: #fff; box-shadow: 0 2px 8px rgba(0,0,0,0.3); white-space: nowrap; }
.marquee { width: max-content; animation: marquee-scroll 8s linear infinite; }
.marquee-track { display: flex; gap: 0; padding-right: 32px; }
.marquee-item { white-space: nowrap; }
.marquee-fade { position: relative; }
.marquee-fade::before, .marquee-fade::after { content: ''; position: absolute; top: 0; bottom: 0; width: 30px; z-index: 2; pointer-events: none; }
.marquee-fade::before { left: 0; background: linear-gradient(90deg, rgba(0,0,0,0.4), transparent); }
.marquee-fade::after { right: 0; background: linear-gradient(-90deg, rgba(0,0,0,0.4), transparent); }
@keyframes marquee-scroll { 0% { transform: translateX(0); } 100% { transform: translateX(-50%); } }
</style>
