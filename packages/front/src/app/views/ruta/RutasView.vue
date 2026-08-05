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

const params = computed(() => ({
    fromLat: parseFloat(String(route.query.fromLat)),
    fromLon: parseFloat(String(route.query.fromLon)),
    fromName: String(route.query.fromName || ""),
    toLat: parseFloat(String(route.query.toLat)),
    toLon: parseFloat(String(route.query.toLon)),
    toName: String(route.query.toName || ""),
    time: typeof route.query.time === "string" ? route.query.time : undefined,
    arriveBy: route.query.arriveBy === "1" || route.query.arriveBy === "true",
    timeMode: typeof route.query.timeMode === "string" ? route.query.timeMode : undefined,
}));

const plans = ref<RoutePlan[]>([]);
const loading = ref(true);
const error = ref("");
const filter = ref("Salir ahora");

const FILTERS = ["Salir ahora", "Menos transbordos", "Menos caminata"];

const mapRef = ref<{ map: MapLibreMap | null } | null>(null);
const selectedIdx = ref(0);

const sortedPlans = computed(() => {
    const list = [...plans.value];
    if (filter.value === "Menos transbordos") list.sort((a, b) => a.transfers - b.transfers);
    else if (filter.value === "Menos caminata") list.sort((a, b) => a.walkMinutes - b.walkMinutes);
    else list.sort((a, b) => a.totalMinutes - b.totalMinutes);
    return list;
});

const selectedPlan = computed(() => sortedPlans.value[selectedIdx.value] ?? null);

const mapLegs = computed(() => {
    const plan = selectedPlan.value;
    if (!plan) return [];
    return plan.legs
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

async function load() {
    loading.value = true;
    error.value = "";
    const p = params.value;
    if (!isFinite(p.fromLat) || !isFinite(p.fromLon) || !isFinite(p.toLat) || !isFinite(p.toLon)) {
        error.value = t("planner.noResults");
        loading.value = false;
        return;
    }
    const result = await planTrip({
        fromLat: p.fromLat, fromLon: p.fromLon, toLat: p.toLat, toLon: p.toLon,
        time: p.time,
        arriveBy: p.arriveBy,
    });
    plans.value = result;
    selectedIdx.value = 0;
    loading.value = false;
    if (!result.length) error.value = t("planner.noResults");
    nextTick(() => fitMap());
}

function swap() {
    const p = params.value;
    router.push({
        name: "ruta-resultados",
        query: {
            fromLat: p.toLat, fromLon: p.toLon, fromName: p.toName,
            toLat: p.fromLat, toLon: p.fromLon, toName: p.fromName,
            ...(p.time ? { time: p.time, arriveBy: p.arriveBy ? "1" : "0" } : {}),
        },
    });
}

function goBack() {
    router.push({ name: "ruta" });
}

function openPlan(plan: RoutePlan) {
    const p = params.value;
    trackEvent("planner_plan_opened", { idx: plan.id, from: p.fromName, to: p.toName });
    router.push({
        name: "ruta-detalle",
        params: { idx: plan.id },
        query: {
            fromLat: p.fromLat, fromLon: p.fromLon, fromName: p.fromName,
            toLat: p.toLat, toLon: p.toLon, toName: p.toName,
            ...(p.time ? { time: p.time, arriveBy: p.arriveBy ? "1" : "0" } : {}),
        },
    });
}

const ridesOf = (plan: RoutePlan) => plan.legs.filter((l): l is Extract<Leg, { kind: "ride" }> => l.kind === "ride");

onMounted(load);
</script>

<template>
    <main class="relative h-dvh overflow-y-auto no-scrollbar bg-slate-50 text-slate-900 pb-24">
        <!-- Mapa -->
        <div class="fixed top-0 inset-x-0 h-[42vh] z-0 bg-primary/10">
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

        <!-- Cabecera flotante origen → destino -->
        <div class="fixed top-0 inset-x-0 z-30 px-3 pt-3">
            <div class="flex items-center gap-2 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200/70 shadow-lg shadow-primary/10 p-2">
                <button @click="goBack" :aria-label="t('common.back')" class="shrink-0 h-9 w-9 grid place-items-center rounded-xl hover:bg-slate-100 transition-colors cursor-pointer">
                    <span class="material-symbols-outlined text-[20px]">arrow_back</span>
                </button>
                <div class="flex-1 min-w-0">
                    <router-link
                        :to="{ name: 'ruta', query: { from: params.fromName, fromLat: params.fromLat, fromLon: params.fromLon, field: 'from', ...(params.time ? { time: params.time, arriveBy: params.arriveBy ? '1' : '0', timeMode: params.timeMode || 'depart' } : {}) } }"
                        class="flex items-center gap-2 text-xs font-semibold truncate"
                    >
                        <span class="material-symbols-outlined text-[14px] text-primary">trip_origin</span>
                        <span class="truncate">{{ params.fromName }}</span>
                    </router-link>
                    <div class="h-px bg-slate-200/70 my-1.5 ml-5" />
                    <router-link
                        :to="{ name: 'ruta', query: { from: params.fromName, fromLat: params.fromLat, fromLon: params.fromLon, to: params.toName, toLat: params.toLat, toLon: params.toLon, field: 'to', ...(params.time ? { time: params.time, arriveBy: params.arriveBy ? '1' : '0', timeMode: params.timeMode || 'depart' } : {}) } }"
                        class="flex items-center gap-2 text-xs font-semibold truncate"
                    >
                        <span class="material-symbols-outlined text-[14px] text-primary">stop_circle</span>
                        <span class="truncate">{{ params.toName }}</span>
                    </router-link>
                </div>
                <button @click="swap" :aria-label="t('planner.swap')" class="shrink-0 h-9 w-9 grid place-items-center rounded-xl bg-primary/10 text-primary cursor-pointer">
                    <span class="material-symbols-outlined text-[18px]">swap_vert</span>
                </button>
            </div>
        </div>

        <!-- Hoja de resultados -->
        <div class="relative z-10 mt-[40vh]">
            <section class="rounded-t-3xl bg-slate-50 shadow-[0_-8px_24px_-8px_rgba(15,23,42,0.15)] min-h-[62vh] pb-6">
                <div class="pt-2.5 pb-1 flex justify-center">
                    <span class="h-1.5 w-10 rounded-full bg-slate-200" />
                </div>

                <div class="px-5 pt-2">
                    <p class="text-xs font-medium uppercase tracking-[0.18em] text-primary/70">
                        {{ plans.length }} {{ t('planner.options') }}
                    </p>
                    <h1 class="mt-0.5 text-xl font-bold tracking-tight">{{ t('planner.suggestedRoutes') }}</h1>
                </div>

                <div class="mt-3 px-5 -mx-1 flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    <button
                        v-for="f in FILTERS"
                        :key="f"
                        @click="filter = f"
                        :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap border cursor-pointer', filter === f ? 'bg-primary text-white border-primary shadow-sm shadow-primary/20' : 'bg-white text-slate-500 border-slate-200/70 hover:border-primary/40']"
                    >
                        {{ f }}
                    </button>
                </div>

                <p v-if="loading" class="px-4 mt-6 text-center text-sm text-slate-500">{{ t('planner.searching') }}</p>
                <p v-else-if="error" class="px-4 mt-6 text-center text-sm text-slate-500">{{ error }}</p>

                <ul v-else class="px-4 mt-3 space-y-2.5">
                    <li v-for="(plan, i) in sortedPlans" :key="plan.id">
                        <button
                            @click="openPlan(plan)"
                            class="group block w-full text-left p-3.5 rounded-2xl bg-white border border-slate-200/70 hover:border-primary/40 hover:shadow-md hover:shadow-primary/5 transition-all active:scale-[0.99] cursor-pointer"
                        >
                            <div class="flex items-start gap-3">
                                <div class="flex-1 min-w-0">
                                    <div class="flex items-center gap-2">
                                        <span class="text-2xl font-extrabold tracking-tight leading-none">
                                            {{ plan.totalMinutes }}
                                            <span class="text-sm font-bold text-slate-500 ml-0.5">{{ t('common.min') }}</span>
                                        </span>
                                        <span v-if="i === 0" class="h-5 px-2 grid place-items-center rounded-full bg-primary text-white text-[10px] font-bold uppercase tracking-wide">
                                            {{ plan.label }}
                                        </span>
                                    </div>
                                    <p class="mt-1 text-xs text-slate-500 font-medium">
                                        {{ plan.departTime }} – {{ plan.arriveTime }} · {{ t('planner.estimatedArrival') }}
                                    </p>
                                </div>
                                <div class="shrink-0 h-9 w-9 grid place-items-center rounded-full bg-primary/10 text-primary group-hover:bg-primary group-hover:text-white transition-colors">
                                    <span class="material-symbols-outlined text-[18px]">chevron_right</span>
                                </div>
                            </div>

                            <!-- Tira visual de tramos -->
                            <div class="mt-3 flex items-center gap-1.5 flex-wrap">
                                <span class="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-slate-100 text-slate-500 text-xs font-semibold">
                                    <span class="material-symbols-outlined text-[13px]">directions_walk</span>{{ plan.walkMinutes }} min
                                </span>
                                <span v-for="(r, ri) in ridesOf(plan)" :key="`${r.code}-${ri}`" class="flex items-center gap-1.5">
                                    <span class="material-symbols-outlined text-[14px] text-slate-400">chevron_right</span>
                                    <span class="h-7 px-2.5 grid place-items-center rounded-lg text-white text-xs font-bold shadow-sm" :style="{ backgroundColor: r.color }">
                                        {{ r.code }}
                                    </span>
                                </span>
                            </div>

                            <div class="mt-3 pt-3 border-t border-slate-100 flex items-center gap-3 text-[11px] font-medium text-slate-500">
                                <span class="inline-flex items-center gap-1">
                                    <span class="material-symbols-outlined text-[13px]">repeat</span>
                                    {{ plan.transfers === 0 ? t('planner.direct') : t('planner.transfersPlural', { count: plan.transfers }) }}
                                </span>
                                <span class="inline-flex items-center gap-1">
                                    <span class="material-symbols-outlined text-[13px]">schedule</span>
                                    {{ t('planner.departsIn', { count: ridesOf(plan)[0]?.departsInMin ?? 0 }) }}
                                </span>
                                <span class="inline-flex items-center gap-1">
                                    <span class="material-symbols-outlined text-[13px]">eco</span>
                                    {{ plan.co2Grams }} g CO₂
                                </span>
                                <span class="ml-auto font-bold text-slate-900">{{ plan.price }}</span>
                            </div>
                        </button>
                    </li>
                </ul>
            </section>
        </div>
    </main>
</template>
