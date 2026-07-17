<script setup lang="ts">
import { api, type VehiclePos, type Line } from "../api";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useWebSocket } from "../../composables/useWebSocket";
import OdometerNumber from "../../components/ui/OdometerNumber.vue";
import { getLineColor } from "../../lib/line-colors";
import Skeleton from "boneyard-js/vue";

function fmtMin(minutes: number): string {
    if (minutes > 70) {
        const h = Math.floor(minutes / 60);
        const m = minutes % 60;
        return `${h}h ${m}min`;
    }
    return `${minutes} min`;
}
const vehicles = ref<VehiclePos[]>([]);
const linesMap = ref<Record<string, string>>({});
type NearbyLineEntry = { direction: string; destination: string; stop: { code: string; name: string; distance: number; latitude: number; longitude: number; company?: string }; times: Array<{ minutes: number[]; destiny: string; line: string }> | null; timesLoading: boolean };
const nearbyLines = ref<Array<{ line: string; displayCode: string; lineName: string; displayName: string; entries: NearbyLineEntry[] }>>([]);
const userLocation = ref<{ lat: number; lon: number } | null>(null);
const locationError = ref<string | null>(null);
const cleanupFns: Array<() => void> = [];
const carouselIdx = ref<Record<string, number>>({});
const { fetchTimesWithFallback } = useWebSocket();
const searchQuery = ref("");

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

        const data = await api<Array<{ line: string; displayCode: string; lineName: string; displayName: string; entries: { direction: string; destination: string; stop: { code: string; name: string; distance: number; latitude: number; longitude: number; company?: string } }[] }>>(`/api/lines-nearby?lat=${c.lat}&lon=${c.lng}&radius=${radius}`);
        if (!data) return;
        nearbyLines.value = data.map((l) => ({
            ...l,
            entries: l.entries.map((e) => ({ ...e, times: null, timesLoading: true })),
        }));

        const timesFetched = new Set<string>();
        for (const nl of nearbyLines.value) {
            for (const entry of nl.entries) {
                if (timesFetched.has(entry.stop.code)) continue;
                timesFetched.add(entry.stop.code);
                const _code = entry.stop.code;
                const _line = nl.line;
                const unsub = fetchTimesWithFallback(_code, (data: any) => {
                    const allTimes = data as Array<{ minutes: number[]; destiny: string; line: string }>;
                    const arr = nearbyLines.value;
                    let changed = false;
                    for (const nl2 of arr) {
                        for (const e of nl2.entries) {
                            if (e.stop.code === _code) {
                                const lineTimes = allTimes.filter((t) => t.line === nl2.line || t.line === nl2.displayCode);
                                e.times = lineTimes.length > 0 ? lineTimes : allTimes;
                                e.timesLoading = false;
                                changed = true;
                            }
                        }
                    }
                    if (changed) nearbyLines.value = arr.slice();
                }, 5000, entry.stop.company);
                cleanupFns.push(unsub);
            }
        }
    }

    updateNearbyStops();
    map.on("moveend", updateNearbyStops);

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
    <main class="relative min-h-screen bg-slate-50 text-slate-900">
        <!-- Fixed map background -->
        <div class="fixed top-0 inset-x-0 z-0" style="height:55vh">
            <div id="home-map" class="w-full h-full"></div>
            <div class="pointer-events-none absolute bottom-0 inset-x-0 h-16 bg-gradient-to-b from-transparent to-black/10"></div>

            <!-- Floating actions -->
            <div class="absolute top-14 right-4 flex flex-col gap-2">
                <button class="h-10 w-10 grid place-items-center rounded-full bg-white shadow-md text-primary active:scale-95 transition-transform" aria-label="Capas">
                    <span class="material-symbols-outlined text-[22px]">layers</span>
                </button>
                <button @click="requestLocation" class="h-10 w-10 grid place-items-center rounded-full bg-white shadow-md text-primary active:scale-95 transition-transform" aria-label="Mi ubicación">
                    <span class="material-symbols-outlined text-[22px]">my_location</span>
                </button>
            </div>
        </div>

        <!-- Scrollable sheet -->
        <div class="relative z-10 mt-[50vh]">
            <section class="rounded-t-3xl bg-slate-50 shadow-[0_-8px_24px_-8px_rgba(15,23,42,0.15)] min-h-[60vh] pb-6">
                <!-- Handle -->
                <div class="pt-2.5 pb-1 flex justify-center">
                    <span class="h-1.5 w-10 rounded-full bg-slate-200" />
                </div>

                <!-- Search -->
                <div class="px-5 pb-1">
                    <div class="relative">
                        <span class="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">search</span>
                        <input
                            v-model="searchQuery"
                            placeholder="Buscar parada, línea o destino..."
                            class="w-full h-10 pl-10 pr-4 rounded-xl bg-slate-200/60 text-sm text-slate-900 placeholder:text-slate-500 outline-none focus:ring-2 focus:ring-primary transition-all"
                        />
                    </div>
                </div>

                <div class="px-5 pt-3 pb-2">
                    <p class="text-xs font-medium uppercase tracking-[0.18em] text-primary/70">Cerca de ti</p>
                    <h1 class="mt-0.5 text-xl font-bold tracking-tight">Líneas cercanas</h1>
                    <p class="text-xs text-slate-500 mt-0.5">Desliza cada tarjeta para ver el sentido de vuelta.</p>
                </div>

                <ul class="px-4 mt-2 space-y-2.5">
                    <li v-for="nl in filteredLines" :key="nl.line">
                        <article class="relative rounded-2xl overflow-hidden shadow-sm active:scale-[0.99] transition-transform cursor-pointer select-none" :style="{ backgroundColor: getLineColor(nl.line) }">
                            <div @touchstart="(e) => onCarouselTouchStart(e, nl)" @touchend="(e) => onCarouselTouchEnd(e, nl)" @wheel="(e) => onCarouselWheel(e, nl)" class="relative overflow-hidden touch-pan-y">
                                <div class="flex transition-transform duration-300 ease-out" :style="{ transform: `translateX(-${(carouselIdx[nl.line] ?? 0) * 100}%)` }">
                                    <div v-for="entry in nl.entries" :key="entry.direction" class="w-full flex-shrink-0">
                                        <div class="px-4 py-3 flex items-center justify-between gap-3" @click="() => router.push('/paradas/' + entry.stop.code)">
                                            <div class="min-w-0 flex-1">
                                                <div class="text-white font-black text-[26px] leading-none tracking-tight">{{ nl.displayCode }}</div>
                                                <div class="flex items-center gap-1 mt-1 text-white/85 text-sm overflow-hidden">
                                                    <span class="material-symbols-outlined text-[16px] shrink-0">arrow_forward</span>
                                                    <span class="truncate font-semibold">{{ entry.destination }}</span>
                                                </div>
                                                <div class="text-white/65 text-xs mt-0.5 truncate">{{ entry.stop.name }} · {{ entry.stop.distance < 1 ? Math.round(entry.stop.distance * 1000) + 'm' : entry.stop.distance.toFixed(1) + 'km' }} · {{ entry.stop.company?.charAt(0).toUpperCase() + entry.stop.company?.slice(1) }}</div>
                                            </div>

                                            <div class="flex-shrink-0 text-center min-w-[52px]">
                                                <Skeleton name="mapa-card-times" :loading="entry.timesLoading" transition animate="pulse" color="rgba(255,255,255,0.15)" dark-color="rgba(255,255,255,0.15)">
                                                    <div v-if="entry.times?.length" class="text-white flex flex-col items-center">
                                                        <div class="flex items-baseline gap-1">
                                                            <template v-if="entry.times[0].minutes[0] > 70">
                                                                <div class="text-xl font-black leading-none whitespace-nowrap">{{ fmtMin(entry.times[0].minutes[0]) }}</div>
                                                            </template>
                                                            <template v-else>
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
                                                            </template>
                                                        </div>
                                                        <div class="text-[10px] text-white/70 font-semibold leading-tight">minutos</div>
                                                    </div>
                                                    <div v-else class="text-white/50 text-xs">--</div>
                                                    <template #fallback>
                                                        <div class="flex flex-col items-center animate-pulse">
                                                            <div class="flex items-baseline gap-1">
                                                                <div class="h-7 w-10 rounded bg-white/30"></div>
                                                                <div class="h-4 w-6 rounded bg-white/20"></div>
                                                            </div>
                                                            <div class="h-3 w-10 rounded bg-white/20 mt-1"></div>
                                                        </div>
                                                    </template>
                                                </Skeleton>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <!-- Dots -->
                            <div v-if="nl.entries.length > 1" class="absolute bottom-1.5 left-0 right-0 flex justify-center gap-1.5 pointer-events-none">
                                <span v-for="(_, ei2) in nl.entries" :key="ei2" class="h-1.5 w-1.5 rounded-full transition-colors" :class="ei2 === (carouselIdx[nl.line] ?? 0) ? 'bg-white' : 'bg-white/40'" />
                            </div>
                        </article>
                    </li>
                </ul>

                <div v-if="filteredLines.length === 0" class="flex flex-col items-center py-16 text-slate-400">
                    <span class="material-symbols-outlined text-5xl mb-3">search</span>
                    <p class="text-base font-medium text-slate-500">{{ searchQuery ? "Sin resultados" : (locationError || "Buscando líneas cercanas...") }}</p>
                </div>
            </section>
        </div>
    </main>
</template>

<style scoped>
:deep(.stop-tooltip) { font-size: 11px; font-weight: 600; padding: 3px 8px; border: none; border-radius: 8px; background: rgba(255,255,255,0.95); box-shadow: 0 1px 4px rgba(0,0,0,0.15); }
@keyframes waveInnerPulse { 0%,100% { opacity: 0.25; } 30%,70% { opacity: 1; } }
@keyframes waveOuterPulse { 0%,100% { opacity: 0.25; } 50%,90% { opacity: 1; } }
:deep(.animate-arc-inner) { animation: waveInnerPulse 1.8s infinite ease-in-out; }
:deep(.animate-arc-outer) { animation: waveOuterPulse 1.8s infinite ease-in-out; }
:deep(.bus-tooltip) { font-size: 11px; font-weight: 700; padding: 3px 8px; border: none; border-radius: 8px; background: rgba(255,255,255,0.95); box-shadow: 0 2px 8px rgba(0,0,0,0.2); }
:deep(.stop-focus-tooltip) { font-size: 12px; font-weight: 700; padding: 4px 10px; border: none; border-radius: 8px; background: rgba(0,0,0,0.8); color: #fff; box-shadow: 0 2px 8px rgba(0,0,0,0.3); white-space: nowrap; }
</style>