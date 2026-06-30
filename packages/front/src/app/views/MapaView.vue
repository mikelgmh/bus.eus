<script setup lang="ts">
import { api, type VehiclePos, type Line } from "../api";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

const vehicles = ref<VehiclePos[]>([]);
const linesMap = ref<Record<string, string>>({});
const nearbyStops = ref<Array<{ code: string; name: string; distance: number; latitude: number; longitude: number; lines: string[] }>>([]);
const userLocation = ref<{ lat: number; lon: number } | null>(null);
const locationError = ref<string | null>(null);
const expandedStopCode = ref<string | null>(null);
const stopTimes = ref<Array<{ minutes: number[]; destiny: string; line: string }>>([]);
const timesLoading = ref(false);

let map: L.Map | null = null;
let userMarker: L.Marker | null = null;
let stopMarkers: L.Marker[] = [];
let vehicleMarkers: L.Marker[] = [];

const lineColors: Record<string, string> = {
    A3336: "#059669", A3911: "#16a34a", A3517: "#15803d",
    A3115: "#65a30d", A3136: "#0d9488", A3515: "#4d7c0f",
    A3915: "#10b981", A3512: "#34d399", A0651: "#22c55e",
};

function getLineColor(code: string | null): string {
    if (!code) return "#6B7280";
    return lineColors[code] ?? `hsl(${120 + Math.abs(code.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % 60}, 50%, 40%)`;
}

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

    const stopIcon = L.divIcon({
        html: '<div style="display:flex;align-items:center;justify-content:center;width:22px;height:22px;background:white;border:2px solid #005bb7;border-radius:4px;box-shadow:0 1px 4px rgba(0,0,0,0.2)"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#005bb7" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="14" rx="2" ry="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="3" x2="9" y2="17"/><line x1="15" y1="3" x2="15" y2="17"/><circle cx="7" cy="19" r="1"/><circle cx="17" cy="19" r="1"/></svg></div>',
        className: "", iconSize: [22, 22], iconAnchor: [11, 11],
    });

    // Nearby stops from API
    api<Array<{ code: string; name: string; lines: string[]; latitude: number; longitude: number; distance: number }>>(`/api/stops-nearby?lat=${center[0]}&lon=${center[1]}&radius=5`).then((stops) => {
        if (!stops) return;
        const filtered = stops.slice(0, 20);
        nearbyStops.value = filtered;

        for (const s of filtered) {
            const m = L.marker([s.latitude, s.longitude], { icon: stopIcon }).addTo(map!);
            m.bindTooltip(s.name, { direction: "top", className: "stop-tooltip" });
            m.on("click", () => scrollToStop(s.code));
            stopMarkers.push(m);
        }
    });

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

function goToStop(code: string) {
    router.push("/paradas/" + code);
}

async function fetchStopTimes(stopCode: string) {
    timesLoading.value = true;
    stopTimes.value = [];
    const data = await fetch(`/api/stops-times/${stopCode}`).then(r => r.json()).catch(() => null) as Array<{ minutes: number[]; destiny: string; line: string }> | null;
    if (data) stopTimes.value = data;
    timesLoading.value = false;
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

function toggleStopTimes(code: string) {
    if (expandedStopCode.value === code) {
        expandedStopCode.value = null;
        stopTimes.value = [];
        return;
    }
    expandedStopCode.value = code;
    fetchStopTimes(code);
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

onMounted(requestLocation);
</script>

<template>
    <div class="absolute inset-0 z-0 w-full h-full">
        <div id="home-map" class="absolute inset-0 z-0"></div>

        <div class="absolute top-14 right-4 flex flex-col gap-3 z-20">
            <button @click="requestLocation" class="size-10 bg-white/95 backdrop-blur-md rounded-xl flex items-center justify-center text-gray-700 shadow-lg border border-gray-100 active:scale-95 transition-transform">
                <span class="material-symbols-outlined text-xl">my_location</span>
            </button>
        </div>

        <div class="absolute top-14 left-4 z-20">
            <router-link to="/lineas" class="size-10 bg-white/95 backdrop-blur-md rounded-xl flex items-center justify-center text-gray-700 shadow-lg border border-gray-100 active:scale-95 transition-transform">
                <span class="material-symbols-outlined text-xl">search</span>
            </router-link>
        </div>
    </div>

    <BottomSheet>
        <div class="px-5 pt-2 pb-4">
            <div class="relative group">
                <div class="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none text-gray-400">
                    <span class="material-symbols-outlined text-[22px]">search</span>
                </div>
                <input class="block w-full p-3.5 pl-11 text-base text-gray-900 border border-transparent rounded-2xl bg-gray-100/80 focus:ring-primary focus:bg-white focus:border-gray-200 transition-all placeholder-gray-500" placeholder="Buscar parada..." type="text" />
            </div>
        </div>

        <div class="flex-1 overflow-y-auto no-scrollbar pb-8 bg-white">
            <div class="px-5 pt-2 pb-3 flex justify-between items-center">
                <h2 class="text-xl font-bold text-gray-900">Paradas cercanas ({{ nearbyStops.length }})</h2>
            </div>

            <div class="flex flex-col gap-3 px-4">
                <div v-for="s in nearbyStops" :key="s.code">
                    <div :data-stop-code="s.code" @click="toggleStopTimes(s.code)" class="bg-white p-4 rounded-2xl shadow-sm border border-gray-50 active:bg-gray-50 transition-colors cursor-pointer">
                        <div class="flex items-center justify-between mb-2">
                            <div class="flex items-center gap-3 overflow-hidden">
                                <div class="flex-shrink-0 size-10 rounded-full bg-primary/10 flex items-center justify-center">
                                    <span class="material-symbols-outlined text-primary text-[20px]">location_on</span>
                                </div>
                                <div class="flex flex-col min-w-0">
                                    <h3 class="font-bold text-gray-900 truncate text-base">{{ s.name }}</h3>
                                    <p class="text-sm text-gray-500 truncate mt-0.5 flex items-center gap-1">
                                        <span class="material-symbols-outlined text-[12px]">straighten</span>
                                        {{ s.distance < 1 ? Math.round(s.distance * 1000) + 'm' : s.distance.toFixed(1) + 'km' }}
                                    </p>
                                </div>
                            </div>
                            <span class="material-symbols-outlined text-gray-300">{{ expandedStopCode === s.code ? 'expand_less' : 'chevron_right' }}</span>
                        </div>
                        <div v-if="s.lines?.length" class="flex gap-1.5 flex-wrap">
                            <span v-for="line in s.lines.slice(0, 5)" :key="line" class="text-xs font-bold px-2 py-0.5 rounded bg-primary/10 text-primary">{{ line }}</span>
                            <span v-if="s.lines.length > 5" class="text-xs text-gray-400">+{{ s.lines.length - 5 }}</span>
                        </div>
                    </div>
                    <div v-if="expandedStopCode === s.code" class="overflow-hidden transition-all duration-300" style="max-height:340px">
                        <div class="mx-1 mt-1 mb-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
                            <div v-if="timesLoading" class="text-sm text-slate-500 text-center py-2">Cargando tiempos...</div>
                            <div v-else-if="!stopTimes.length" class="text-sm text-slate-500 text-center py-2">No hay datos de tiempos</div>
                            <div v-else>
                                <div v-for="t in stopTimes" :key="t.line + t.destiny" class="flex items-center justify-between py-1.5 border-b border-slate-100 last:border-0">
                                    <div class="flex items-center gap-2">
                                        <span class="text-xs font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-700">{{ t.line }}</span>
                                        <span class="text-sm text-slate-600">{{ t.destiny }}</span>
                                    </div>
                                    <div class="text-right">
                                        <span v-if="t.minutes[0] === 0" class="text-sm font-bold text-green-600">Llegando</span>
                                        <span v-else class="text-sm font-bold text-primary">{{ t.minutes[0] }}'</span>
                                        <span v-if="t.minutes[1] > 0" class="text-xs text-slate-400 ml-1">+{{ t.minutes[1] }}'</span>
                                    </div>
                                </div>
                                <div class="mt-2 text-center">
                                    <span @click.stop="goToStop(s.code)" class="text-xs font-semibold text-primary hover:underline cursor-pointer">Ver más</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div v-if="nearbyStops.length === 0" class="flex flex-col items-center py-16 text-gray-400">
                    <span class="material-symbols-outlined text-5xl mb-3">search</span>
                    <p class="text-base font-medium text-gray-500">{{ locationError || "Buscando paradas cercanas..." }}</p>
                </div>
            </div>

            <div v-if="vehicles.length" class="px-5 pt-6 pb-3 flex justify-between items-center">
                <h2 class="text-xl font-bold text-gray-900">Vehículos cerca ({{ vehicles.length }})</h2>
                <router-link to="/lineas" class="text-sm text-primary font-semibold">Ver líneas</router-link>
            </div>

            <div class="flex flex-col gap-3 px-4">
                <router-link v-for="v in vehicles" :key="v.vehicleRef" :to="`/lineas/${v.lineCode}`" class="bg-white p-4 rounded-2xl shadow-sm border border-gray-50 flex items-center justify-between group active:bg-gray-50 transition-colors cursor-pointer">
                    <div class="flex items-center gap-4 overflow-hidden">
                        <div class="flex-shrink-0 size-11 rounded-full flex items-center justify-center font-bold text-base shadow-sm text-white" :style="{ backgroundColor: getLineColor(v.lineCode), boxShadow: `0 0 0 4px ${getLineColor(v.lineCode)}20` }">
                            {{ v.lineCode ?? "?" }}
                        </div>
                        <div class="flex flex-col min-w-0">
                            <h3 class="font-bold text-gray-900 truncate text-base">{{ linesMap[v.lineCode ?? ""]?.split(" - ")[0] ?? `Bus ${v.vehicleRef}` }}</h3>
                            <p class="text-sm text-gray-500 truncate mt-0.5">Vehículo #{{ v.vehicleRef }}</p>
                        </div>
                    </div>
                    <div class="flex flex-col items-end flex-shrink-0 pl-2">
                        <span class="text-xl font-bold text-green-600 leading-none">{{ timeAgo(v.recordedAt) }}</span>
                        <span class="text-[10px] text-gray-500 mt-1 font-bold bg-gray-100 px-2 py-0.5 rounded uppercase tracking-wider">Live</span>
                    </div>
                </router-link>

                <div v-if="vehicles.length === 0 && nearbyStops.length > 0" class="flex flex-col items-center py-8 text-gray-400">
                    <span class="material-symbols-outlined text-4xl mb-3">directions_bus_off</span>
                    <p class="text-base font-medium text-gray-500">No hay vehículos cerca</p>
                </div>
            </div>

            <div class="h-24 w-full"></div>
        </div>
    </BottomSheet>
</template>

<style scoped>
#home-map { width: 100%; height: 100%; }
:deep(.stop-tooltip) { font-size: 11px; font-weight: 600; padding: 3px 8px; border: none; border-radius: 8px; background: rgba(255,255,255,0.95); box-shadow: 0 1px 4px rgba(0,0,0,0.15); }
:deep(.bus-tooltip) { font-size: 11px; font-weight: 700; padding: 3px 8px; border: none; border-radius: 8px; background: rgba(255,255,255,0.95); box-shadow: 0 2px 8px rgba(0,0,0,0.2); }
</style>
