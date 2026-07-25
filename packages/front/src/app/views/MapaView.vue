<script setup lang="ts">
import { api, type VehiclePos, type Line } from "../api";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useWebSocket } from "../../composables/useWebSocket";
import { getLineColor } from "../../lib/line-colors";
import { API_URL } from "../../lib/api-url";
import NearbyLineCard, { type NearbyLineEntry } from "./NearbyLineCard.vue";

const vehicles = ref<VehiclePos[]>([]);
const linesMap = ref<Record<string, string>>({});
const nearbyLines = ref<Array<{ line: string; displayCode: string; lineName: string; displayName: string; entries: NearbyLineEntry[] }>>([]);
const nearbyLinesLoading = ref(true);
const userLocation = ref<{ lat: number; lon: number } | null>(null);
const locationError = ref<string | null>(null);
const locationPermission = ref<'prompt' | 'granted' | 'denied' | 'error' | 'loading'>('loading');
const cleanupFns: Array<() => void> = [];
const { fetchTimesWithFallback } = useWebSocket();
const searchQuery = ref("");
const nearbyPage = ref(1);
const nearbyTotal = ref(0);
const nearbyLoadingMore = ref(false);
const sentinelEl = ref<HTMLElement | null>(null);
const timesFetchedSet = new Set<string>();
let sentinelObserver: IntersectionObserver | null = null;
let loadNearbyLinesPage: ((reset: boolean) => Promise<void>) | null = null;

const notices = ref<Array<{ id: number; title: string; message: string; type: string }>>([]);
onMounted(async () => {
    const res = await fetch(`${API_URL}/api/notices`);
    if (res.ok) notices.value = await res.json();
});

async function loadMoreNearbyLines() {
    if (nearbyLoadingMore.value || nearbyLines.value.length >= nearbyTotal.value) return;
    nearbyPage.value++;
    if (loadNearbyLinesPage) await loadNearbyLinesPage(false);
}

onMounted(() => {
    sentinelObserver = new IntersectionObserver((entries) => {
        if (entries[0].isIntersecting) loadMoreNearbyLines();
    }, { rootMargin: "200px" });
});

watch(sentinelEl, (el) => {
    if (el && sentinelObserver) sentinelObserver.observe(el);
});

onUnmounted(() => {
    if (sentinelObserver) sentinelObserver.disconnect();
});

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
let mapInitialized = false;
let initialLinesLoaded = false;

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

    const companyColors: Record<string, string> = { bizkaibus: "#33995F", kbus: "#DC2626", bilbobus: "#2563EB", metro: "#FF2900", renfe: "#D7001E", euskotren: "#1DB446" };

    function stopIcon(company?: string) {
        const color = companyColors[company || ""] || "#6B7280";
        const isMetro = company === "metro";
        const inner = isMetro
            ? `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r="6.5" stroke-width="2.2"/><circle cx="12" cy="12" r="9.5" stroke-width="2.8"/></svg>`
            : `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="14" rx="2" ry="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="3" x2="9" y2="17"/><line x1="15" y1="3" x2="15" y2="17"/><circle cx="7" cy="19" r="1"/><circle cx="17" cy="19" r="1"/></svg>`;
        return L.divIcon({
            html: `<div style="display:flex;align-items:center;justify-content:center;width:22px;height:22px;background:white;border:2px solid ${color};border-radius:${isMetro ? '50%' : '4px'};box-shadow:0 1px 4px rgba(0,0,0,0.2)">${inner}</div>`,
            className: "", iconSize: [22, 22], iconAnchor: [11, 11],
        });
    }

    async function updateNearbyStops(reset = true) {
        if (!map) return;
        if (reset) {
            nearbyLinesLoading.value = true;
            nearbyPage.value = 1;
            timesFetchedSet.clear();
        } else {
            nearbyLoadingMore.value = true;
        }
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

        const res = await api<{ data: Array<{ line: string; displayCode: string; lineName: string; displayName: string; entries: { direction: string; destination: string; stop: { code: string; name: string; distance: number; latitude: number; longitude: number; company?: string } }[] }>; total: number }>(`/api/lines-nearby?lat=${c.lat}&lon=${c.lng}&radius=${radius}&page=${nearbyPage.value}&limit=15`);
        if (!res) { nearbyLinesLoading.value = false; nearbyLoadingMore.value = false; return; }
        const mapped = res.data.map((l) => ({
            ...l,
            entries: l.entries.map((e) => ({ ...e, times: null, timesLoading: true })),
        }));
        if (reset) {
            nearbyLines.value = mapped;
        } else {
            nearbyLines.value = [...nearbyLines.value, ...mapped];
        }
        nearbyTotal.value = res.total;

        for (const nl of mapped) {
            for (const entry of nl.entries) {
                if (timesFetchedSet.has(entry.stop.code)) continue;
                timesFetchedSet.add(entry.stop.code);
                const _code = entry.stop.code;
                const _line = nl.line;
                const unsub = fetchTimesWithFallback(_code, (data: any) => {
                    const allTimes = data as Array<{ minutes: number[]; destiny: string; line: string }>;
                    const arr = nearbyLines.value;
                    let changed = false;
                    for (const nl2 of arr) {
                        for (const e of nl2.entries) {
                            if (e.stop.code === _code) {
                                const lineTimes = allTimes.filter((t) => {
                                    if (t.line !== nl2.line && t.line !== nl2.displayCode) return false;
                                    if (e.stop.company === "metro" && e.destination && t.destiny && t.destiny !== e.destination) return false;
                                    return true;
                                });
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
        nearbyLinesLoading.value = false;
        nearbyLoadingMore.value = false;
        if (reset) initialLinesLoaded = true;
    }

    loadNearbyLinesPage = updateNearbyStops;
    updateNearbyStops(true);
    map.on("moveend", () => updateNearbyStops(true));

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
    console.log("[geo] requestLocation called", new Error().stack);
    if (!navigator.geolocation) {
        console.log("[geo] geolocation NOT available");
        locationError.value = "Geolocalización no disponible";
        locationPermission.value = 'denied';
        return;
    }
    console.log("[geo] geolocation available, calling getCurrentPosition...");
    locationPermission.value = 'prompt';
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            console.log("[geo] SUCCESS", pos.coords.latitude, pos.coords.longitude);
            const { latitude, longitude } = pos.coords;
            userLocation.value = { lat: latitude, lon: longitude };
            locationPermission.value = 'granted';
            if (map) {
                map.setView([latitude, longitude], 15, { animate: false });
                userMarker?.setLatLng([latitude, longitude]);
                // Re-fetch nearby lines for the new location
                if (initialLinesLoaded) {
                    map.fire('moveend');
                }
            }
        },
        (err) => {
            console.log("[geo] ERROR code=" + err.code + " message=" + err.message);
            if (err.code === 1) {
                console.log("[geo] PERMISSION_DENIED");
                locationPermission.value = 'denied';
                locationError.value = "Has denegado el acceso a la ubicación. Actívalo en los ajustes del navegador.";
            } else if (err.code === 2) {
                console.log("[geo] POSITION_UNAVAILABLE");
                locationPermission.value = 'error';
                locationError.value = "Tu dispositivo no ha podido determinar tu ubicación. Prueba desde otro dispositivo o activa el GPS/WiFi.";
            } else {
                console.log("[geo] TIMEOUT or other error");
                locationPermission.value = 'error';
                locationError.value = "No se pudo obtener la ubicación. Inténtalo de nuevo.";
            }
        },
        { enableHighAccuracy: false, timeout: 15000 },
    );
    console.log("[geo] getCurrentPosition called, waiting for response...");
}

onMounted(() => {
    console.log("[geo] onMounted, initMap with default location immediately");
    initMap([43.26, -2.93]);
    mapInitialized = true;

    if (!navigator.geolocation) {
        console.log("[geo] geolocation NOT available");
        locationPermission.value = 'denied';
        locationError.value = "Geolocalización no disponible";
        return;
    }
    locationPermission.value = 'prompt';
    requestLocation();
});
onUnmounted(() => {
    for (const fn of cleanupFns) fn();
});
</script>

<template>
    <main class="relative h-dvh overflow-y-auto no-scrollbar bg-slate-50 text-slate-900">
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
            <section class="rounded-t-3xl bg-slate-50 shadow-[0_-8px_24px_-8px_rgba(15,23,42,0.15)] min-h-[60vh]">
                <!-- Handle -->
                <div class="pt-2.5 pb-1 flex justify-center">
                    <span class="h-1.5 w-10 rounded-full bg-slate-200" />
                </div>

                <div class="px-5 pt-3 pb-2">
                    <div v-if="locationPermission === 'prompt'" class="mb-3 bg-amber-50 border border-amber-200 rounded-xl p-3.5">
                        <div class="flex items-start gap-2.5">
                            <span class="material-symbols-outlined text-amber-600 text-[18px] shrink-0 mt-0.5">info</span>
                            <p class="text-xs text-amber-800 leading-relaxed">Para ver paradas cercanas, permite el acceso a tu ubicación.</p>
                        </div>
                        <button @click="requestLocation" class="mt-2.5 w-full text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 active:bg-amber-300 rounded-lg py-2.5 transition-colors cursor-pointer">
                            Solicitar ubicación
                        </button>
                    </div>
                    <div v-else-if="locationPermission === 'denied'" class="mb-3 flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-xl p-3.5">
                        <span class="material-symbols-outlined text-red-600 text-[18px] shrink-0 mt-0.5">location_off</span>
                        <p class="text-xs text-red-800 leading-relaxed">Has denegado el acceso a la ubicación. Actívalo en los ajustes del navegador para ver paradas cercanas.</p>
                    </div>
                    <div v-else-if="locationPermission === 'error'" class="mb-3 flex items-start gap-2.5 bg-orange-50 border border-orange-200 rounded-xl p-3.5">
                        <span class="material-symbols-outlined text-orange-600 text-[18px] shrink-0 mt-0.5">gps_off</span>
                        <p class="text-xs text-orange-800 leading-relaxed">{{ locationError || "No se ha podido determinar la ubicación. Activa el GPS o WiFi e inténtalo de nuevo." }}</p>
                    </div>

                    <!-- Active notices -->
                    <div v-for="n in notices" :key="n.id" class="mb-3 flex items-start gap-2.5 rounded-xl p-3.5" :class="{
                        'bg-blue-50 border border-blue-200': n.type === 'info',
                        'bg-amber-50 border border-amber-200': n.type === 'warning',
                        'bg-red-50 border border-red-200': n.type === 'error',
                    }">
                        <span class="material-symbols-outlined text-[18px] shrink-0 mt-0.5" :class="{
                            'text-blue-600': n.type === 'info',
                            'text-amber-600': n.type === 'warning',
                            'text-red-600': n.type === 'error',
                        }">{{ n.type === 'error' ? 'error' : n.type === 'warning' ? 'warning' : 'info' }}</span>
                        <div>
                            <p v-if="n.title" class="text-xs font-bold" :class="{
                                'text-blue-800': n.type === 'info',
                                'text-amber-800': n.type === 'warning',
                                'text-red-800': n.type === 'error',
                            }">{{ n.title }}</p>
                            <p class="text-xs leading-relaxed" :class="{
                                'text-blue-800': n.type === 'info',
                                'text-amber-800': n.type === 'warning',
                                'text-red-800': n.type === 'error',
                            }">{{ n.message }}</p>
                        </div>
                    </div>

                    <p class="text-xs font-medium uppercase tracking-[0.18em] text-primary/70">Cerca de ti</p>
                    <h1 class="mt-0.5 text-xl font-bold tracking-tight">Líneas cercanas</h1>
                    <p class="text-xs text-slate-500 mt-0.5">Desliza cada tarjeta para ver el sentido de vuelta.</p>
                </div>

                <ul v-if="!nearbyLinesLoading" class="px-4 mt-2 space-y-2.5">
                    <li v-for="nl in filteredLines" :key="nl.line">
                        <NearbyLineCard
                            :line="nl.line"
                            :display-code="nl.displayCode"
                            :line-name="nl.lineName"
                            :entries="nl.entries"
                            @focus-stop="(lat, lon, name) => focusStop(lat, lon, name)"
                        />
                    </li>
                </ul>

                <div v-if="nearbyLinesLoading" class="px-4 mt-2 space-y-2.5" aria-busy="true">
                    <div v-for="i in 2" :key="i" class="bg-white rounded-2xl border border-slate-100 shadow-[0_4px_12px_rgba(0,0,0,0.03)] p-4 animate-pulse">
                        <div class="flex items-center justify-between mb-3">
                            <div class="flex items-center gap-3 flex-1">
                                <div class="h-10 w-16 rounded-xl bg-slate-200" />
                                <div class="space-y-1.5 flex-1">
                                    <div class="h-4 w-3/4 bg-slate-200 rounded" />
                                    <div class="h-3 w-1/2 bg-slate-200 rounded" />
                                </div>
                            </div>
                            <div class="flex items-center gap-2">
                                <div class="h-6 w-6 rounded-full bg-slate-200" />
                                <div class="h-6 w-6 rounded-full bg-slate-200" />
                            </div>
                        </div>
                        <div class="space-y-1">
                            <div class="h-4 w-full bg-slate-200 rounded" />
                            <div class="h-4 w-2/3 bg-slate-200 rounded" />
                        </div>
                    </div>
                </div>

                <div v-if="!nearbyLinesLoading && filteredLines.length === 0" class="flex flex-col items-center py-16 text-slate-400">
                    <span class="material-symbols-outlined text-5xl mb-3">search</span>
                    <p class="text-base font-medium text-slate-500">{{ searchQuery ? "Sin resultados" : (locationPermission === 'error' ? "No hay líneas cercanas sin ubicación" : locationError || (locationPermission === 'denied' ? "Activa la ubicación en los ajustes del navegador" : "Buscando líneas cercanas...")) }}</p>
                </div>

                <!-- Infinite scroll sentinel -->
                <div ref="sentinelEl" v-if="nearbyLines.length < nearbyTotal" class="flex justify-center py-4">
                    <span v-if="nearbyLoadingMore" class="material-symbols-outlined text-slate-300 animate-spin">progress_activity</span>
                </div>

                <div class="h-24"></div>
            </section>
        </div>
    </main>
</template>

<style scoped>
:deep(.stop-tooltip) { font-size: 11px; font-weight: 600; padding: 3px 8px; border: none; border-radius: 8px; background: rgba(255,255,255,0.95); box-shadow: 0 1px 4px rgba(0,0,0,0.15); }
:deep(.bus-tooltip) { font-size: 11px; font-weight: 700; padding: 3px 8px; border: none; border-radius: 8px; background: rgba(255,255,255,0.95); box-shadow: 0 2px 8px rgba(0,0,0,0.2); }
:deep(.stop-focus-tooltip) { font-size: 12px; font-weight: 700; padding: 4px 10px; border: none; border-radius: 8px; background: rgba(0,0,0,0.8); color: #fff; box-shadow: 0 2px 8px rgba(0,0,0,0.3); white-space: nowrap; }
</style>