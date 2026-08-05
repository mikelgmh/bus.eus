<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from "vue";
import { useI18n } from "vue-i18n";
import { planTrip, type RoutePlan, type Leg } from "../../../lib/routing";
import { Map as MapView, MapMarker, MarkerContent, MapRoute } from "../../../components/ui/map";
import type { Map as MapLibreMap } from "maplibre-gl";
import { trackEvent } from "../../../lib/umami";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const idx = Number(route.params.idx ?? 0);
const params = computed(() => ({
    fromLat: parseFloat(String(route.query.fromLat)),
    fromLon: parseFloat(String(route.query.fromLon)),
    fromName: String(route.query.fromName || ""),
    toLat: parseFloat(String(route.query.toLat)),
    toLon: parseFloat(String(route.query.toLon)),
    toName: String(route.query.toName || ""),
    time: typeof route.query.time === "string" ? route.query.time : undefined,
    arriveBy: route.query.arriveBy === "1" || route.query.arriveBy === "true",
}));

const plans = ref<RoutePlan[]>([]);
const loading = ref(true);
const expanded = ref<Set<number>>(new Set());
const plan = computed<RoutePlan | null>(() => plans.value[idx] ?? plans.value[0] ?? null);

const mapRef = ref<{ map: MapLibreMap | null } | null>(null);

const mapLegs = computed(() => {
    const p = plan.value;
    if (!p) return [];
    return p.legs
        .filter((l): l is Extract<Leg, { geometry: unknown }> => "geometry" in l && !!l.geometry)
        .map((l) => ({
            coords: l.geometry!,
            color: l.kind === "walk" ? "#94a3b8" : l.color,
            width: l.kind === "walk" ? 3 : 4,
            opacity: 0.85,
            dashArray: l.kind === "walk" ? ([1, 6] as [number, number]) : undefined,
        }));
});

const mapCoords = computed<[number, number][]>(() => mapLegs.value.flatMap((l) => l.coords));

function fitMap() {
    const m = mapRef.value?.map;
    const coords = mapCoords.value;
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

function toggleStops(i: number) {
    const next = new Set(expanded.value);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    expanded.value = next;
}

async function load() {
    const p = params.value;
    if (!isFinite(p.fromLat) || !isFinite(p.fromLon) || !isFinite(p.toLat) || !isFinite(p.toLon)) {
        loading.value = false;
        return;
    }
    const result = await planTrip({
        fromLat: p.fromLat, fromLon: p.fromLon, toLat: p.toLat, toLon: p.toLon,
        time: p.time,
        arriveBy: p.arriveBy,
    });
    plans.value = result;
    loading.value = false;
    nextTick(() => fitMap());
}

function goBack() {
    const p = params.value;
    router.push({
        name: "ruta-resultados",
        query: {
            fromLat: p.fromLat, fromLon: p.fromLon, fromName: p.fromName,
            toLat: p.toLat, toLon: p.toLon, toName: p.toName,
            ...(p.time ? { time: p.time, arriveBy: p.arriveBy ? "1" : "0" } : {}),
        },
    });
}

function share() {
    trackEvent("planner_share", { idx: String(idx) });
    const url = window.location.href;
    if (navigator.share) navigator.share({ url }).catch(() => {});
    else navigator.clipboard?.writeText(url);
}

function startTrip() {
    trackEvent("planner_start_trip", { idx: String(idx) });
}

onMounted(load);
</script>

<template>
    <main class="relative h-dvh overflow-y-auto no-scrollbar bg-slate-50 text-slate-900 pb-24">
        <!-- Mapa -->
        <div class="fixed top-0 inset-x-0 h-[38vh] z-0 bg-primary/10">
            <MapView ref="mapRef" theme="light" class="w-full h-full" :center="[-2.93, 43.26]" :zoom="12">
                <MapRoute
                    v-for="(leg, i) in mapLegs"
                    :key="i"
                    :coordinates="leg.coords"
                    :color="leg.color"
                    :width="leg.width"
                    :opacity="leg.opacity"
                    :dash-array="leg.dashArray"
                />
                <MapMarker :longitude="params.fromLon" :latitude="params.fromLat">
                    <MarkerContent><div class="size-4 rounded-full bg-emerald-500 border-2 border-white shadow-md"></div></MarkerContent>
                </MapMarker>
                <MapMarker :longitude="params.toLon" :latitude="params.toLat">
                    <MarkerContent><div class="size-4 rounded-full bg-rose-500 border-2 border-white shadow-md"></div></MarkerContent>
                </MapMarker>
            </MapView>
            <div class="pointer-events-none absolute bottom-0 inset-x-0 h-16 bg-gradient-to-b from-transparent to-black/10" />
        </div>

        <div class="fixed top-0 inset-x-0 z-30 px-3 pt-3 flex items-center gap-2">
            <button @click="goBack" :aria-label="t('common.back')" class="h-10 w-10 grid place-items-center rounded-full bg-white/95 backdrop-blur-md border border-slate-200/70 shadow-md cursor-pointer">
                <span class="material-symbols-outlined text-[20px]">arrow_back</span>
            </button>
            <button @click="share" :aria-label="t('lineDetail.share')" class="ml-auto h-10 w-10 grid place-items-center rounded-full bg-white/95 backdrop-blur-md border border-slate-200/70 shadow-md text-primary cursor-pointer">
                <span class="material-symbols-outlined text-[20px]">share</span>
            </button>
        </div>

        <div class="relative z-10 mt-[36vh]">
            <section class="rounded-t-3xl bg-slate-50 shadow-[0_-8px_24px_-8px_rgba(15,23,42,0.15)] min-h-[66vh] pb-6">
                <div class="pt-2.5 pb-1 flex justify-center">
                    <span class="h-1.5 w-10 rounded-full bg-slate-200" />
                </div>

                <div v-if="loading" class="px-4 py-10 text-center text-sm text-slate-500">{{ t('planner.searching') }}</div>
                <template v-else-if="plan">
                    <!-- Resumen -->
                    <div class="px-5 pt-2">
                        <p class="text-xs font-medium uppercase tracking-[0.18em] text-primary/70">{{ plan.label }}</p>
                        <div class="mt-1 flex items-end gap-2">
                            <h1 class="text-3xl font-extrabold tracking-tight leading-none">
                                {{ plan.totalMinutes }}
                                <span class="text-base font-bold text-slate-500 ml-1">{{ t('common.min') }}</span>
                            </h1>
                            <p class="text-sm font-semibold text-slate-500 pb-0.5">
                                {{ plan.departTime }} – {{ plan.arriveTime }}
                            </p>
                        </div>
                        <p class="mt-1 text-xs text-slate-500 truncate">
                            {{ params.fromName }} → {{ params.toName }}
                        </p>

                        <div class="mt-3 grid grid-cols-4 gap-2">
                            <div class="rounded-xl bg-white border border-slate-200/70 px-2 py-2 text-center">
                                <span class="material-symbols-outlined text-[16px] text-primary">directions_walk</span>
                                <p class="mt-0.5 text-sm font-bold leading-none">{{ plan.walkMinutes }}′</p>
                                <p class="text-[10px] text-slate-500 font-medium mt-0.5">{{ t('planner.walk') }}</p>
                            </div>
                            <div class="rounded-xl bg-white border border-slate-200/70 px-2 py-2 text-center">
                                <span class="material-symbols-outlined text-[16px] text-primary">repeat</span>
                                <p class="mt-0.5 text-sm font-bold leading-none">{{ plan.transfers }}</p>
                                <p class="text-[10px] text-slate-500 font-medium mt-0.5">{{ t('planner.transfersLabel') }}</p>
                            </div>
                            <div class="rounded-xl bg-white border border-slate-200/70 px-2 py-2 text-center">
                                <span class="material-symbols-outlined text-[16px] text-primary">eco</span>
                                <p class="mt-0.5 text-sm font-bold leading-none">{{ plan.co2Grams }}g</p>
                                <p class="text-[10px] text-slate-500 font-medium mt-0.5">CO₂</p>
                            </div>
                            <div class="rounded-xl bg-white border border-slate-200/70 px-2 py-2 text-center">
                                <span class="material-symbols-outlined text-[16px] text-primary">confirmation_number</span>
                                <p class="mt-0.5 text-sm font-bold leading-none">{{ plan.price }}</p>
                                <p class="text-[10px] text-slate-500 font-medium mt-0.5">{{ t('planner.ticket') }}</p>
                            </div>
                        </div>

                        <div class="mt-3 flex items-center gap-2 rounded-2xl bg-primary/5 px-3 py-2.5">
                            <span class="material-symbols-outlined text-[18px] text-primary shrink-0">radar</span>
                            <p class="text-[11px] font-medium text-primary leading-snug">
                                {{ t('planner.reliability', { level: plan.reliability }) }}
                            </p>
                        </div>
                    </div>

                    <!-- Paso a paso -->
                    <div class="px-4 mt-5">
                        <div class="flex items-center gap-2 mb-3 px-1">
                            <span class="h-1.5 w-1.5 rounded-full bg-primary" />
                            <h2 class="text-xs font-bold uppercase tracking-[0.16em] text-primary">{{ t('planner.stepByStep') }}</h2>
                            <div class="flex-1 h-px bg-slate-200/70" />
                        </div>

                        <ol class="space-y-1">
                            <li class="flex items-stretch gap-2">
                                <div class="relative shrink-0 w-10 self-stretch flex justify-center">
                                    <span class="absolute top-0 bottom-0 w-0.5 bg-slate-200" />
                                    <span class="relative z-10 mt-1 h-5 w-5 grid place-items-center rounded-full bg-primary text-white shadow-sm">
                                        <span class="material-symbols-outlined text-[12px]">location_on</span>
                                    </span>
                                </div>
                                <div class="flex-1 pb-4 pt-0.5">
                                    <p class="text-sm font-bold leading-tight">{{ params.fromName }}</p>
                                    <p class="text-xs text-slate-500 font-medium mt-0.5">{{ t('planner.departure') }} · {{ plan.departTime }}</p>
                                </div>
                            </li>

                            <li v-for="(leg, i) in plan.legs" :key="i" class="flex items-stretch gap-2">
                                <div class="relative shrink-0 w-10 self-stretch flex justify-center">
                                    <span
                                        v-if="leg.kind !== 'ride'"
                                        class="absolute top-0 bottom-0 w-0.5"
                                        :style="{ backgroundImage: 'repeating-linear-gradient(to bottom, #cbd5e1 0 4px, transparent 4px 8px)' }"
                                    />
                                    <span
                                        v-else
                                        class="absolute top-0 bottom-0 w-1 rounded-full"
                                        :style="{ backgroundColor: leg.color }"
                                    />
                                    <span
                                        class="relative z-10 mt-1 h-5 w-5 grid place-items-center rounded-full shadow-sm"
                                        :style="leg.kind === 'ride' ? { backgroundColor: leg.color, color: '#fff' } : leg.kind === 'walk' ? { backgroundColor: '#e2e8f0', color: '#64748b' } : { backgroundColor: '#fef3c7', color: '#92400e' }"
                                    >
                                        <span class="material-symbols-outlined text-[12px]">{{ leg.kind === 'ride' ? 'directions_bus' : leg.kind === 'walk' ? 'directions_walk' : 'schedule' }}</span>
                                    </span>
                                </div>

                                <div class="flex-1 pb-4">
                                    <template v-if="leg.kind === 'walk'">
                                        <p class="text-sm font-semibold leading-tight">
                                            {{ t('planner.walkLeg', { minutes: leg.minutes, meters: leg.meters }) }}
                                        </p>
                                        <p class="text-xs text-slate-500 mt-0.5 leading-snug">{{ leg.instruction }}</p>
                                    </template>

                                    <template v-else-if="leg.kind === 'wait'">
                                        <p class="text-xs font-semibold text-slate-500">
                                            {{ t('planner.waitLeg', { minutes: leg.minutes, at: leg.at }) }}
                                        </p>
                                    </template>

                                    <template v-else>
                                        <div class="rounded-2xl bg-white border border-slate-200/70 overflow-hidden">
                                            <div class="p-3">
                                                <div class="flex items-center gap-2.5">
                                                    <span class="shrink-0 h-9 min-w-11 px-2 grid place-items-center rounded-xl text-white font-bold text-xs shadow-sm" :style="{ backgroundColor: leg.color }">
                                                        {{ leg.code }}
                                                    </span>
                                                    <div class="flex-1 min-w-0">
                                                        <p class="text-sm font-bold truncate leading-tight">{{ leg.headsign }}</p>
                                                        <p class="text-[11px] text-slate-500 font-medium truncate">{{ leg.company }}</p>
                                                    </div>
                                                    <span class="shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-primary/10 text-primary text-[11px] font-bold">
                                                        <span class="relative flex h-1.5 w-1.5">
                                                            <span class="absolute inline-flex h-full w-full rounded-full bg-primary opacity-70 animate-ping" />
                                                            <span class="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
                                                        </span>
                                                        {{ leg.departsInMin }}′
                                                    </span>
                                                </div>

                                                <div class="mt-3 space-y-2">
                                                    <!-- Sube -->
                                                    <div class="flex items-center gap-3">
                                                        <span class="w-9 text-xs font-bold tabular-nums text-slate-900">{{ leg.boardTime }}</span>
                                                        <span class="h-2.5 w-2.5 rounded-full border-2 bg-white shrink-0" :style="{ borderColor: leg.color }" />
                                                        <span class="flex-1 min-w-0">
                                                            <span class="block text-xs font-semibold truncate">{{ leg.boardStop }}</span>
                                                            <span class="block text-[10px] uppercase tracking-wide text-slate-500 font-bold">{{ t('planner.board') }}</span>
                                                        </span>
                                                    </div>

                                                    <button @click="toggleStops(i)" class="flex items-center gap-1.5 ml-12 text-[11px] font-semibold text-primary cursor-pointer">
                                                        {{ leg.intermediateStops.length }} {{ t('planner.stops') }} · {{ leg.minutes }} {{ t('common.min') }}
                                                        <span class="material-symbols-outlined text-[14px] transition-transform" :class="expanded.has(i) ? 'rotate-180' : ''">expand_more</span>
                                                    </button>

                                                    <ul v-if="expanded.has(i)" class="ml-12 space-y-1.5 border-l border-dashed border-slate-300 pl-3">
                                                        <li v-for="s in leg.intermediateStops" :key="s.name" class="flex items-center gap-2 text-[11px]">
                                                            <span class="font-semibold text-slate-500 tabular-nums w-9">{{ s.time }}</span>
                                                            <span class="truncate text-slate-700">{{ s.name }}</span>
                                                        </li>
                                                    </ul>

                                                    <!-- Baja -->
                                                    <div class="flex items-center gap-3">
                                                        <span class="w-9 text-xs font-bold tabular-nums text-slate-900">{{ leg.alightTime }}</span>
                                                        <span class="h-2.5 w-2.5 rounded-full border-2 bg-white shrink-0" :style="{ borderColor: leg.color }" />
                                                        <span class="flex-1 min-w-0">
                                                            <span class="block text-xs font-semibold truncate">{{ leg.alightStop }}</span>
                                                            <span class="block text-[10px] uppercase tracking-wide text-slate-500 font-bold">{{ t('planner.alight') }}</span>
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </template>
                                </div>
                            </li>

                            <li class="flex items-stretch gap-2">
                                <div class="relative shrink-0 w-10 self-stretch flex justify-center">
                                    <span class="relative z-10 mt-1 h-5 w-5 grid place-items-center rounded-full bg-primary text-white shadow-sm">
                                        <span class="material-symbols-outlined text-[12px]">location_on</span>
                                    </span>
                                </div>
                                <div class="flex-1 pb-4 pt-0.5">
                                    <p class="text-sm font-bold leading-tight">{{ params.toName }}</p>
                                    <p class="text-xs text-slate-500 font-medium mt-0.5">{{ t('planner.arrival') }} · {{ plan.arriveTime }}</p>
                                </div>
                            </li>
                        </ol>
                    </div>

                    <div class="px-4 mt-5">
                        <button @click="startTrip" class="w-full h-12 rounded-2xl bg-primary text-white text-sm font-bold shadow-lg shadow-primary/25 transition-all active:scale-[0.99] cursor-pointer">
                            {{ t('planner.startTrip') }}
                        </button>
                    </div>
                </template>
            </section>
        </div>
    </main>
</template>
