<script setup lang="ts">
import { api, type Line } from "../api";
import { Map as MapView, MapMarker, MarkerContent, MarkerTooltip, MapPopup, StopClusterLayer } from "../../components/ui/map";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useWebSocket } from "../../composables/useWebSocket";
import { API_URL } from "../../lib/api-url";
import { trackEvent } from "../../lib/umami";
import { useI18n } from "vue-i18n";
import NearbyLineCard, { type NearbyLineEntry } from "./NearbyLineCard.vue";

const { t } = useI18n();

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

const router = useRouter();

// --- Map (mapcn-vue) ---
const homeMapRef = ref<{ map: MapLibreMap | null } | null>(null);
const userMarkerPos = ref<{ lat: number; lon: number }>({ lat: 43.26, lon: -2.93 });
const stopPoints = ref<Array<{ code: string; name: string; lat: number; lon: number; company?: string }>>([]);
const focusedStop = ref<{ lat: number; lon: number; name: string } | null>(null);
let nearbySeq = 0;
let skipNextMoveend = false;
let nearbyLinesTracked = false;

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getMap(): MapLibreMap | null {
    return homeMapRef.value?.map ?? null;
}

function goToStop(code: string) {
    trackEvent("map_stop_clicked", { stop: code });
    router.push("/paradas/" + code);
}

async function updateNearbyStops(reset = true) {
    const map = getMap();
    if (!map) return;
    const bounds = map.getBounds();
    const c = bounds.getCenter();
    const ne = bounds.getNorthEast();
    // The map may not be fully initialised yet (0-size container / NaN camera);
    // skip and let the map 'load' / 'moveend' events retry. Don't bump the
    // sequence here so a later, valid call still wins.
    if (!isFinite(c.lat) || !isFinite(c.lng) || !isFinite(ne.lat) || !isFinite(ne.lng)) return;
    const seq = ++nearbySeq;
    const radius = Math.max(0.5, haversineKm(c.lat, c.lng, ne.lat, ne.lng));
    if (reset) {
        nearbyLinesLoading.value = true;
        nearbyPage.value = 1;
        timesFetchedSet.clear();
    } else {
        nearbyLoadingMore.value = true;
    }

    const stops = await api<Array<{ code: string; name: string; latitude: number; longitude: number; distance: number; company?: string }>>(`/api/stops-nearby?lat=${c.lat}&lon=${c.lng}&radius=${radius}`);
    if (seq !== nearbySeq) return; // superseded by a newer update (e.g. geolocation jump)
    if (stops) {
        stopPoints.value = stops.map((s) => ({
            code: s.code,
            name: s.name,
            lat: s.latitude,
            lon: s.longitude,
            company: s.company,
        }));
    } else {
        stopPoints.value = [];
    }

    const res = await api<{ data: Array<{ line: string; displayCode: string; lineName: string; displayName: string; entries: { direction: string; destination: string; stop: { code: string; name: string; distance: number; latitude: number; longitude: number; company?: string } }[] }>; total: number }>(`/api/lines-nearby?lat=${c.lat}&lon=${c.lng}&radius=${radius}&page=${nearbyPage.value}&limit=15`);
    if (seq !== nearbySeq) return;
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
    if (reset && !nearbyLinesTracked && mapped.length > 0) {
        nearbyLinesTracked = true;
        const distinctLines = [...new Set(mapped.map((l) => l.line))];
        trackEvent("nearby_lines_viewed", { count: distinctLines.length, total: res.total });
    }
}

loadNearbyLinesPage = updateNearbyStops;

watch(() => homeMapRef.value?.map, (m) => {
    if (!m) return;
    m.on("moveend", () => {
        if (skipNextMoveend) {
            skipNextMoveend = false;
            return;
        }
        updateNearbyStops(true);
    });
    // Ensure nearby data is fetched once the map is truly ready (style loaded),
    // in case the initial call above ran before the map had valid bounds.
    m.once("load", () => updateNearbyStops(true));
    if (userLocation.value) {
        m.jumpTo({ center: [userLocation.value.lon, userLocation.value.lat], zoom: 15 });
        userMarkerPos.value = userLocation.value;
    }
    updateNearbyStops(true);

    api<Line[]>("/api/lines").then((l) => {
        if (l) for (const line of l) linesMap.value[line.code] = line.description;
    });
});

function focusStop(lat: number, lon: number, name: string) {
    focusedStop.value = { lat, lon, name };
    const m = getMap();
    if (m) {
        skipNextMoveend = true;
        m.jumpTo({ center: [lon, lat], zoom: Math.max(m.getZoom(), 16) });
    }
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
            trackEvent("location_granted");
            userMarkerPos.value = { lat: latitude, lon: longitude };
            const m = getMap();
            if (m) {
                m.jumpTo({ center: [longitude, latitude], zoom: 15 });
                // 'moveend' (disparado por jumpTo) re-consulta las líneas cercanas
            }
        },
        (err) => {
            console.log("[geo] ERROR code=" + err.code + " message=" + err.message);
            if (err.code === 1) {
                console.log("[geo] PERMISSION_DENIED");
                locationPermission.value = 'denied';
                locationError.value = "Has denegado el acceso a la ubicación. Actívalo en los ajustes del navegador.";
                trackEvent("location_denied");
            } else if (err.code === 2) {
                console.log("[geo] POSITION_UNAVAILABLE");
                locationPermission.value = 'error';
                locationError.value = "Tu dispositivo no ha podido determinar tu ubicación. Prueba desde otro dispositivo o activa el GPS/WiFi.";
                trackEvent("location_unavailable");
            } else {
                console.log("[geo] TIMEOUT or other error");
                locationPermission.value = 'error';
                locationError.value = "No se pudo obtener la ubicación. Inténtalo de nuevo.";
                trackEvent("location_error");
            }
        },
        { enableHighAccuracy: false, timeout: 15000 },
    );
    console.log("[geo] getCurrentPosition called, waiting for response...");
}

onMounted(() => {
    console.log("[geo] onMounted, map initializes with default location");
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
            <MapView
                ref="homeMapRef"
                theme="light"
                class="w-full h-full"
                :center="[-2.93, 43.26]"
                :zoom="15"
            >
                <MapMarker :longitude="userMarkerPos.lon" :latitude="userMarkerPos.lat">
                    <MarkerContent>
                        <div class="relative flex items-center justify-center size-6">
                            <div class="absolute inset-0 rounded-full bg-primary/30 animate-ping"></div>
                            <div class="relative size-3.5 bg-primary border-2 border-white rounded-full shadow-md"></div>
                        </div>
                    </MarkerContent>
                    <MarkerTooltip>{{ t('map.yourLocation') }}</MarkerTooltip>
                </MapMarker>

                <StopClusterLayer :stops="stopPoints" @stop-click="goToStop" />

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
            <div class="pointer-events-none absolute bottom-0 inset-x-0 h-16 bg-gradient-to-b from-transparent to-black/10"></div>
        </div>

        <!-- Buscador de rutas flotante (acceso al planificador) -->
        <div class="fixed top-0 inset-x-0 z-30 px-3 pt-3">
            <div class="flex items-center gap-2">
                <router-link to="/ruta" class="flex-1 flex items-center gap-2.5 h-12 px-4 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200/70 shadow-lg shadow-primary/10 text-sm font-semibold text-slate-500 transition-all active:scale-[0.99] cursor-pointer">
                    <span class="material-symbols-outlined text-[20px] text-primary">search</span>
                    {{ t('planner.whereTo') }}
                </router-link>
                <router-link
                    :to="{ name: 'ruta', query: { from: 'mi-ubicacion', field: 'to' } }"
                    :aria-label="t('planner.useMyLocation')"
                    class="shrink-0 h-12 w-12 grid place-items-center rounded-2xl bg-primary text-white shadow-lg shadow-primary/25 active:scale-95 transition-transform cursor-pointer"
                >
                    <span class="material-symbols-outlined text-[22px]">my_location</span>
                </router-link>
            </div>
        </div>

        <!-- Floating actions (por encima de mapa y hoja) -->
        <div class="fixed top-[76px] right-4 z-30 flex flex-col gap-2">
            <button @click="requestLocation" class="h-10 w-10 grid place-items-center rounded-full bg-white shadow-md text-primary active:scale-95 transition-transform cursor-pointer" :aria-label="t('map.myLocation')">
                <span class="material-symbols-outlined text-[22px]">my_location</span>
            </button>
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
                            <p class="text-xs text-amber-800 leading-relaxed">{{ t('map.locationPrompt') }}</p>
                        </div>
                        <button @click="requestLocation" class="mt-2.5 w-full text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 active:bg-amber-300 rounded-lg py-2.5 transition-colors cursor-pointer">
                            {{ t('map.requestLocation') }}
                        </button>
                    </div>
                    <div v-else-if="locationPermission === 'denied'" class="mb-3 flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-xl p-3.5">
                        <span class="material-symbols-outlined text-red-600 text-[18px] shrink-0 mt-0.5">location_off</span>
                        <p class="text-xs text-red-800 leading-relaxed">{{ t('map.locationDenied') }}</p>
                    </div>
                    <div v-else-if="locationPermission === 'error'" class="mb-3 flex items-start gap-2.5 bg-orange-50 border border-orange-200 rounded-xl p-3.5">
                        <span class="material-symbols-outlined text-orange-600 text-[18px] shrink-0 mt-0.5">gps_off</span>
                        <p class="text-xs text-orange-800 leading-relaxed">{{ locationError || t('map.locationError') }}</p>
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

                    <p class="text-xs font-medium uppercase tracking-[0.18em] text-primary/70">{{ t('map.nearby') }}</p>
                    <h1 class="mt-0.5 text-xl font-bold tracking-tight">{{ t('map.title') }}</h1>
                    <p class="text-xs text-slate-500 mt-0.5">{{ t('map.subtitle') }}</p>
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
                    <p class="text-base font-medium text-slate-500">{{ searchQuery ? t('common.noResults') : (locationPermission === 'error' ? t('map.noLinesNoLocation') : locationError || (locationPermission === 'denied' ? t('map.locationDenied') : t('map.noNearbyLines'))) }}</p>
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
