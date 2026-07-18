<script setup lang="ts">
import { api } from "../api";
import { toggleFavoriteStop, isFavoriteStop, getAllFavoriteStops } from "../favorites";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useWebSocket } from "../../composables/useWebSocket";
import OdometerNumber from "../../components/ui/OdometerNumber.vue";
import Skeleton from "boneyard-js/vue";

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
let stopMap: L.Map | null = null;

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
}

function initStopMap(lat: number, lon: number) {
    if (stopMap) stopMap.remove();
    stopMap = L.map("stop-map", { center: [lat, lon], zoom: 16, zoomControl: false, attributionControl: false });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(stopMap);
    const stopIcon = L.divIcon({
        html: '<div class="relative flex items-center justify-center size-8"><div class="absolute inset-0 rounded-full bg-orange-500/30 animate-ping"></div><div class="relative size-4 bg-orange-500 border-2 border-white rounded-full shadow-md"></div></div>',
        className: "", iconSize: [32, 32], iconAnchor: [16, 16],
    });
    L.marker([lat, lon], { icon: stopIcon }).addTo(stopMap);
}

onMounted(async () => {
    const stop = await api<{ name: string; latitude?: string; longitude?: string; company?: string }>(`/api/stops/${code}`);
    if (stop) {
        stopName.value = stop.name;
        stopCompany.value = stop.company || "";
        if (stop.latitude && stop.longitude) {
            stopCoords.value = { lat: parseFloat(stop.latitude), lon: parseFloat(stop.longitude) };
            nextTick(() => initStopMap(stopCoords.value!.lat, stopCoords.value!.lon));
        }
    }
    const coords = await api<{ latitude: string; longitude: string }>(`/api/stops/${code}/coordinates`);
    if (coords && !stopCoords.value) {
        stopCoords.value = { lat: parseFloat(coords.latitude), lon: parseFloat(coords.longitude) };
        nextTick(() => initStopMap(stopCoords.value!.lat, stopCoords.value!.lon));
    }
    isFav.value = await isFavoriteStop(code);
    const lineQuery = route.query.line as string | undefined;
    if (lineQuery) {
        const bizkaibusLines = await api<string[]>(`/api/stops/${code}/lines`);
        if (bizkaibusLines?.includes(lineQuery)) {
            stopCompany.value = "bizkaibus";
        }
    }
    fetchTimes();
});

onUnmounted(() => {
    if (stopMap) { stopMap.remove(); stopMap = null; }
    if (unsubTimes) unsubTimes();
});

import { getLineColor } from "../../lib/line-colors";

function statusClass(min: number): string {
    if (min <= 0) return "text-green-600";
    if (min <= 3) return "text-green-600";
    return "text-slate-900";
}

function statusText(min: number): string {
    if (min <= 0) return "Ahora";
    if (min <= 3) return `${min} min`;
    return `${min} min`;
}

function statusLabel(min: number): string {
    if (min <= 0) return "En Parada";
    if (min <= 3) return "Llegando";
    return "Próximo";
}

function formatTime(minutes: number): string {
    const d = new Date(Date.now() + minutes * 60000);
    return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

function fmtMin(minutes: number): string {
    if (minutes > 70) {
        const h = Math.floor(minutes / 60);
        const m = minutes % 60;
        return `${h}h ${m}min`;
    }
    return `${minutes} min`;
}

function fetchTimes() {
    timesLoading.value = true;
    const { fetchTimesWithFallback } = useWebSocket();
    unsubTimes = fetchTimesWithFallback(code, (data: any) => {
        stopTimes.value = data as Array<{ minutes: number[]; destiny: string; line: string }>;
        timesLoading.value = false;
    }, 5000, stopCompany.value || undefined);
}
</script>

<template>
    <div class="font-display bg-slate-50 h-dvh overflow-hidden flex flex-col">
        <div class="flex items-center bg-white/80 backdrop-blur-xl px-4 pt-3 md:pt-4 pb-3 justify-between sticky top-0 z-20">
            <button @click="goBack" class="text-slate-900 flex size-10 shrink-0 items-center justify-center rounded-full active:bg-slate-100 transition-colors cursor-pointer">
                <span class="material-symbols-outlined text-[24px]">arrow_back_ios_new</span>
            </button>
            <div class="flex flex-col items-center flex-1 px-2">
                <span class="text-[10px] font-bold text-slate-500 uppercase tracking-[0.1em]">Parada {{ code }}</span>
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
                <div id="stop-map" class="relative w-full aspect-[2/1] max-h-[350px] rounded-2xl overflow-hidden ring-1 ring-slate-200 bg-slate-100"></div>
            </div>

            <div class="px-5 pt-6 pb-2 flex justify-between items-end">
                <div>
                    <h1 class="text-slate-900 text-[22px] font-black leading-tight tracking-tight">Próximas salidas</h1>
                    <p class="text-slate-500 text-xs font-medium mt-1 flex items-center gap-1">
                        <span class="material-symbols-outlined text-[14px]">history</span>
                        Actualizado hace unos segundos
                    </p>
                </div>
            </div>

            <Skeleton name="stop-detail-times" :loading="timesLoading" transition animate="pulse">
                <template #fallback>
                    <div class="space-y-3 mx-4" aria-busy="true">
                        <div v-for="i in 3" :key="i" class="p-4 bg-white rounded-2xl border border-slate-100 shadow-[0_4px_12px_rgba(0,0,0,0.03)] animate-pulse">
                            <div class="flex items-center justify-between mb-3">
                                <div class="flex items-center gap-3">
                                    <div class="h-11 w-16 rounded-xl bg-slate-200" />
                                    <div class="space-y-1.5">
                                        <div class="h-4 w-40 bg-slate-200 rounded" />
                                        <div class="h-3 w-20 bg-slate-200 rounded" />
                                    </div>
                                </div>
                                <div class="h-5 w-5 rounded-full bg-slate-200" />
                            </div>
                            <div class="flex items-center justify-between pt-2 border-t border-slate-50">
                                <div class="space-y-1.5">
                                    <div class="h-6 w-16 bg-slate-200 rounded" />
                                    <div class="h-3 w-12 bg-slate-200 rounded" />
                                </div>
                                <div class="space-y-1 text-right">
                                    <div class="h-3 w-20 bg-slate-200 rounded ml-auto" />
                                    <div class="h-4 w-14 bg-slate-200 rounded ml-auto" />
                                </div>
                            </div>
                        </div>
                    </div>
                </template>
                <div v-if="stopTimes.length === 0" class="mx-4 my-3 p-4 text-center text-sm text-slate-500">No hay datos de tiempos</div>
                <div v-else>
                <div v-for="t in stopTimes" :key="t.line + t.destiny" class="mx-4 my-3 p-4 bg-white rounded-2xl border border-slate-100 shadow-[0_4px_12px_rgba(0,0,0,0.03)]">
                <div class="flex items-center justify-between mb-3">
                    <router-link :to="`/lineas/${t.line}`" class="flex items-center gap-3 overflow-hidden">
                        <div class="flex h-11 px-2 shrink-0 items-center justify-center rounded-xl text-white font-black text-lg" :style="{ backgroundColor: getLineColor(t.line) }">{{ t.line }}</div>
                        <div class="flex flex-col truncate">
                            <span class="text-slate-900 text-base font-bold leading-tight truncate tracking-tight">{{ t.destiny }}</span>
                            <span class="text-slate-500 text-xs truncate">Línea {{ t.line }}</span>
                        </div>
                    </router-link>
                    <div class="shrink-0 flex items-center text-primary">
                        <span class="material-symbols-outlined text-[20px]">rss_feed</span>
                    </div>
                </div>
                <div class="flex items-center justify-between pt-2 border-t border-slate-50">
                    <div class="flex flex-col">
                        <span v-if="t.minutes[0] <= 0" :class="['text-xl font-black tracking-tight', statusClass(t.minutes[0])]">Ahora</span>
                            <span v-else-if="t.minutes[0] > 70" :class="['text-xl font-black tracking-tight', statusClass(t.minutes[0])]">{{ fmtMin(t.minutes[0]) }}</span>
                            <span v-else :class="['text-xl font-black tracking-tight flex items-baseline gap-0.5', statusClass(t.minutes[0])]">
                                <OdometerNumber :value="t.minutes[0]" :duration="600" numberClass="text-xl font-black tracking-tight" />
                                <span class="text-base font-bold">min</span>
                            </span>
                        <span :class="['text-[10px] font-bold uppercase', t.minutes[0] <= 0 ? 'text-green-600/70' : 'text-primary/70']">{{ statusLabel(t.minutes[0]) }}</span>
                    </div>
                    <div class="text-right">
                        <span class="text-[10px] font-bold text-slate-500 uppercase block mb-0.5">Siguientes salidas</span>
                        <span class="text-sm font-medium text-slate-900">
                            <template v-if="t.minutes[1] > 0">{{ formatTime(t.minutes[1]) }}</template>
                            <template v-else>---</template>
                        </span>
                    </div>
                </div>
            </div>
            </div>
            </Skeleton>
        </div>

        <nav class="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/70" style="padding-bottom:env(safe-area-inset-bottom)">
            <ul class="grid grid-cols-3">
                <li>
                    <router-link to="/" class="group flex flex-col items-center justify-center gap-0.5 py-2.5 text-slate-500 transition-colors">
                        <span class="h-9 w-14 grid place-items-center rounded-full">
                            <span class="material-symbols-outlined text-[22px]">map</span>
                        </span>
                        <span class="text-[11px] font-semibold tracking-tight">Mapa</span>
                    </router-link>
                </li>
                <li>
                    <router-link to="/lineas" class="group flex flex-col items-center justify-center gap-0.5 py-2.5 text-primary transition-colors">
                        <span class="h-9 w-14 grid place-items-center rounded-full bg-primary/10">
                            <span class="material-symbols-outlined icon-filled text-[22px]">directions_bus</span>
                        </span>
                        <span class="text-[11px] font-semibold tracking-tight">Líneas</span>
                    </router-link>
                </li>
                <li>
                    <router-link to="/favoritos" class="group flex flex-col items-center justify-center gap-0.5 py-2.5 text-slate-500 transition-colors">
                        <span class="h-9 w-14 grid place-items-center rounded-full">
                            <span class="material-symbols-outlined text-[22px]">favorite</span>
                        </span>
                        <span class="text-[11px] font-semibold tracking-tight">Favoritos</span>
                    </router-link>
                </li>
            </ul>
        </nav>
        <div class="fixed bottom-2 left-1/2 -translate-x-1/2 w-32 h-1.5 bg-slate-200 rounded-full z-40"></div>
    </div>
</template>
