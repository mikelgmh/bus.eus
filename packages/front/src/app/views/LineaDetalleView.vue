<script setup lang="ts">
import { api, type LineDetail, type VehiclePos, type Alert, type RouteData, type Stop } from "../api";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

const route = useRoute();
const code = route.params.code as string;

const line = ref<LineDetail | null>(null);
const vehicles = ref<VehiclePos[]>([]);
const alerts = ref<Alert[]>([]);
const routeData = ref<RouteData | null>(null);
const activeDirection = ref<"ida" | "vuelta">("ida");

const stops = computed(() => activeDirection.value === "ida" ? (line.value?.paradasIda ?? []) : (line.value?.paradasVuelta ?? []));
const destination = computed(() => line.value?.name?.split(" - ").pop() ?? "");
const origin = computed(() => line.value?.name?.split(" - ")[0] ?? "");

function lineColor(code: string): string {
    const map: Record<string, string> = {
        A3336: "#E11D48", A3911: "#059669", A3517: "#2563EB",
        A3115: "#4F46E5", A3136: "#7C3AED", A3515: "#D97706",
        A3915: "#DC2626", A3512: "#0891B2", A0651: "#EA580C",
    };
    return map[code] ?? `hsl(${Math.abs(code.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % 360}, 55%, 50%)`;
}

const activeColor = computed(() => lineColor(code));

let map: L.Map | null = null;

function normalizeCode(c: string): string {
    return String(parseInt(c, 10));
}

const activeStopIndex = computed(() => {
    if (!vehicles.value.length) return -1;
    const ref = vehicles.value[0].stopPointRef;
    if (!ref) return -1;
    const normRef = normalizeCode(ref);
    return stops.value.findIndex((s) => normalizeCode(s.code) === normRef);
});

const activeVehicle = computed(() => vehicles.value[0] ?? null);

function calcETA(fromIdx: number, stop: Stop): number | null {
    if (!activeVehicle.value || fromIdx < 0) return null;
    const vLat = parseFloat(activeVehicle.value.latitude);
    const vLon = parseFloat(activeVehicle.value.longitude);
    const R = 6371;
    const dLat = (stop.coordinates.latitude - vLat) * Math.PI / 180;
    const dLon = (stop.coordinates.longitude - vLon) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(vLat * Math.PI / 180) * Math.cos(stop.coordinates.latitude * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    const km = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    if (km < 0.1) return 0;
    return Math.round((km / 25) * 60);
}

function timeAgo(iso: string): string {
    const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
}

function initMap() {
    const allStops = stops.value.filter((s) => s.coordinates?.latitude && s.coordinates?.longitude);
    const allCoords: [number, number][] = allStops.map((s) => [s.coordinates.latitude, s.coordinates.longitude]);

    const activeRoute = activeDirection.value === "ida" ? routeData.value?.routeIda : routeData.value?.routeVuelta;
    const routeCoords = (activeRoute?.coordinates ?? []).slice(0, 2000) as [number, number][];
    const otherRoute = activeDirection.value === "ida" ? routeData.value?.routeVuelta : routeData.value?.routeIda;
    const otherCoords = (otherRoute?.coordinates ?? []).slice(0, 2000) as [number, number][];
    const center: [number, number] = allCoords.length ? allCoords[Math.floor(allCoords.length / 2)] : [43.26, -2.93];

    if (!document.getElementById("line-map")) return;
    if (map) map.remove();

    map = L.map("line-map", { center, zoom: 12, zoomControl: false, attributionControl: false });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map);

    const color = activeColor.value;

    if (routeCoords.length > 1) {
        L.polyline(routeCoords, { color, weight: 4, opacity: 0.8 }).addTo(map);
    }
    if (otherCoords.length > 1) {
        L.polyline(otherCoords, { color, weight: 3, opacity: 0.3, dashArray: "6, 8" }).addTo(map);
    }

    for (const s of allStops) {
        L.circleMarker([s.coordinates.latitude, s.coordinates.longitude], {
            radius: 4, fillColor: color, color: "#ffffff", weight: 2, fillOpacity: 0.7,
        }).addTo(map).bindTooltip(s.name, { direction: "top", className: "stop-tooltip" });
    }

    if (vehicles.value.length) {
        const icon = L.divIcon({
            html: `<div style="background:${color};width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:2px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.3)"><span class="material-symbols-outlined" style="color:white;font-size:16px">directions_bus</span></div>`,
            className: "", iconSize: [28, 28], iconAnchor: [14, 14],
        });
        for (const v of vehicles.value) {
            const lat = parseFloat(v.latitude);
            const lon = parseFloat(v.longitude);
            if (lat && lon) {
                L.marker([lat, lon], { icon }).addTo(map).bindTooltip("Bus " + v.vehicleRef, { className: "bus-tooltip" });
            }
        }
    }

    const allPts = [...allCoords, ...routeCoords, ...otherCoords];
    if (allPts.length > 1) map.fitBounds(allPts, { padding: [40, 40], maxZoom: 14 });
}

function switchDirection(dir: "ida" | "vuelta") {
    activeDirection.value = dir;
    nextTick(() => initMap());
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

    nextTick(() => initMap());
});

onUnmounted(() => {
    if (map) {
        map.remove();
        map = null;
    }
});
</script>

<template>
    <div class="w-full h-screen overflow-hidden bg-white flex flex-col">
        <header class="flex items-center justify-between px-4 py-3 z-10 shrink-0">
            <router-link to="/lineas" class="w-10 h-10 flex items-center justify-center text-primary active:scale-95 transition-transform rounded-full hover:bg-slate-100">
                <span class="material-symbols-outlined">arrow_back</span>
            </router-link>
            <div class="flex items-center gap-3">
                <div class="font-black text-lg px-3 py-1 rounded-lg text-white" :style="{ backgroundColor: activeColor }">{{ code }}</div>
                <h1 class="text-lg font-extrabold tracking-tight text-slate-900 truncate max-w-[180px]">{{ line?.name ?? code }}</h1>
            </div>
            <button class="w-10 h-10 flex items-center justify-center text-primary active:scale-95 transition-transform rounded-full hover:bg-slate-100">
                <span class="material-symbols-outlined">search</span>
            </button>
        </header>

        <div class="relative flex-1 min-h-0">
            <div id="line-map" class="absolute inset-0 z-0"></div>
            <div class="pointer-events-none absolute bottom-0 w-full h-32 bg-gradient-to-t from-white to-transparent z-10"></div>

            <div class="absolute bottom-2 left-1/2 -translate-x-1/2 z-10 flex gap-1 bg-white/90 backdrop-blur-md rounded-full p-1 shadow-lg border border-slate-200/60">
                <button @click="switchDirection('ida')" :class="['px-4 py-1.5 rounded-full text-sm font-bold transition-all', activeDirection === 'ida' ? 'bg-primary text-white shadow-sm' : 'text-slate-600']">
                    {{ destination || "Ida" }}
                </button>
                <button @click="switchDirection('vuelta')" :class="['px-4 py-1.5 rounded-full text-sm font-bold transition-all', activeDirection === 'vuelta' ? 'bg-primary text-white shadow-sm' : 'text-slate-600']">
                    {{ origin || "Vuelta" }}
                </button>
            </div>
        </div>

        <BottomSheet>

                <div class="px-4 pb-4 border-b border-slate-100 flex flex-col gap-2">
                    <div v-if="vehicles.length" class="flex items-center gap-2 text-xs text-slate-500 mt-2">
                        <span class="material-symbols-outlined text-[16px]">directions_bus</span>
                        <span>{{ vehicles.length }} vehículo{{ vehicles.length !== 1 ? "s" : "" }} activo{{ vehicles.length !== 1 ? "s" : "" }} en ruta</span>
                    </div>
                </div>

                <div v-if="alerts.length" class="px-4 py-2 space-y-2">
                    <div v-for="a in alerts" :key="a.descriptionEs" class="p-3 bg-amber-50 border border-amber-200 rounded-xl text-sm">
                        <div class="flex items-start gap-2">
                            <span class="material-symbols-outlined text-amber-600 text-[18px] mt-0.5">warning</span>
                            <div>
                                <p class="font-semibold text-amber-800 text-xs uppercase tracking-wide">Aviso</p>
                                <p class="text-amber-900 mt-0.5">{{ a.descriptionEs }}</p>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="flex-1 overflow-y-auto px-4 py-2 no-scrollbar">
                    <div v-if="stops.length === 0" class="flex flex-col items-center py-10 text-slate-400">
                        <span class="material-symbols-outlined text-4xl mb-3">route</span>
                        <p class="text-base font-medium">No hay datos de paradas</p>
                    </div>

                    <template v-for="(stop, i) in stops" :key="stop.code">
                        <div :class="['relative flex items-start gap-4 py-2', { 'opacity-50': activeStopIndex >= 0 && i < activeStopIndex }]">
                            <div v-if="i < stops.length - 1" class="absolute left-[15px] top-[24px] bottom-[-24px] w-[2px]" :style="{ backgroundColor: (activeStopIndex >= 0 && i >= activeStopIndex) || i === activeStopIndex ? activeColor : '#e0e3e5' }"></div>
                            <div :class="['relative z-10 w-8 h-8 rounded-full flex items-center justify-center border-2 mt-0.5 flex-shrink-0',
                                i === activeStopIndex ? 'bg-primary border-white shadow-sm' : (activeStopIndex >= 0 && i < activeStopIndex) ? 'bg-slate-100 border-slate-300' : 'bg-white border-slate-300'
                            ]">
                                <span v-if="i === activeStopIndex" class="material-symbols-outlined text-white text-[18px] icon-filled">directions_bus</span>
                                <span v-else-if="i === 0 || i === stops.length - 1" class="material-symbols-outlined text-slate-400 text-[16px]">location_on</span>
                                <span v-else :class="['w-2.5 h-2.5 rounded-full', (activeStopIndex >= 0 && i < activeStopIndex) ? 'bg-slate-400' : 'bg-slate-300']"></span>
                            </div>
                            <div class="flex-1 pb-1 min-w-0">
                                <div class="flex items-baseline justify-between gap-2">
                                    <h3 :class="['text-base font-bold leading-tight truncate', i === activeStopIndex ? 'text-primary' : (activeStopIndex >= 0 && i < activeStopIndex) ? 'text-slate-400' : 'text-slate-900']">
                                        {{ stop.name }}
                                        <span v-if="i === 0" class="text-slate-500 text-xs font-medium ml-1">(Origen)</span>
                                        <span v-if="i === stops.length - 1" class="text-slate-500 text-xs font-medium ml-1">(Destino)</span>
                                    </h3>
                                </div>
                                <div class="flex items-center justify-between mt-1">
                                    <span v-if="activeStopIndex >= 0 && i > activeStopIndex" class="text-sm font-bold text-primary">
                                        {{ calcETA(activeStopIndex, stop) ?? "" }} min
                                    </span>
                                    <span v-else-if="activeStopIndex >= 0 && i < activeStopIndex" class="text-sm text-slate-400">Efectuado</span>
                                    <span v-else-if="i === 0" class="text-sm text-slate-500">Salida</span>
                                    <span v-else class="text-sm text-slate-500">&nbsp;</span>
                                    <router-link :to="`/paradas/${stop.code}`" class="text-sm text-slate-500 hover:text-primary transition-colors">#{{ stop.code }}</router-link>
                                </div>
                            </div>
                        </div>
                    </template>
                </div>

                <div class="shrink-0 border-t border-slate-100 bg-white px-4 py-2 text-center text-[10px] text-slate-400">
                    {{ activeVehicle ? `Bus ${activeVehicle.vehicleRef} · ${vehicles.length} vehículo${vehicles.length !== 1 ? "s" : ""} en ruta` : "Sin datos en tiempo real" }}
                </div>
            </BottomSheet>
    </div>
</template>

<style scoped>
#line-map { width: 100%; height: 100%; }
:deep(.stop-tooltip) { font-size: 10px; font-weight: 600; padding: 2px 6px; border: none; border-radius: 6px; background: rgba(255,255,255,0.95); box-shadow: 0 1px 4px rgba(0,0,0,0.15); }
:deep(.bus-tooltip) { font-size: 11px; font-weight: 700; padding: 3px 8px; border: none; border-radius: 8px; background: rgba(255,255,255,0.95); box-shadow: 0 2px 8px rgba(0,0,0,0.2); }
</style>
