<script setup lang="ts">
import { ref, computed, watch, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { searchPlaces, getSavedPlaces, getRecentPlaces, addRecentPlace, SUGGESTED_PLACES, type Place } from "../../../lib/routing";
import { trackEvent } from "../../../lib/umami";

const { t } = useI18n();
const router = useRouter();
const route = useRoute();

const from = ref<Place | null>(null);
const to = ref<Place | null>(null);
const fromQuery = ref("");
const toQuery = ref("");
const field = ref<"from" | "to">("from");
const results = ref<Place[]>([]);
const saved = ref<Place[]>([]);
const recent = ref<Place[]>([]);
const searching = ref(false);
const locating = ref(false);

// Hora de salida/llegada
const timeMode = ref<"now" | "depart" | "arrive">("now");
const departDateTime = ref("");

const query = computed(() => (field.value === "from" ? fromQuery.value : toQuery.value));

const ready = computed(() => !!from.value && !!to.value);

const placeIcon = (p: Place) =>
    p.kind === "current" ? "my_location"
    : p.kind === "favorite" ? "star"
    : p.kind === "recent" ? "history"
    : p.kind === "stop" ? "stop_circle"
    : "location_on";

let searchSeq = 0;
let debounce: ReturnType<typeof setTimeout> | null = null;

watch(query, (q) => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(async () => {
        const text = q.trim();
        if (text.length < 3) {
            results.value = [];
            return;
        }
        const seq = ++searchSeq;
        searching.value = true;
        const found = await searchPlaces(text);
        if (seq !== searchSeq) return;
        results.value = found;
        searching.value = false;
    }, 300);
});

async function pick(p: Place) {
    addRecentPlace(p);
    results.value = [];
    if (field.value === "from") {
        from.value = p;
        fromQuery.value = p.name;
        if (!to.value) field.value = "to";
    } else {
        to.value = p;
        toQuery.value = p.name;
    }
}

function swap() {
    const f = from.value;
    from.value = to.value;
    to.value = f;
    fromQuery.value = from.value?.name ?? "";
    toQuery.value = to.value?.name ?? "";
}

function useMyLocation() {
    if (!navigator.geolocation) return;
    locating.value = true;
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            const place: Place = {
                id: "current",
                name: t("map.yourLocation"),
                detail: `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`,
                lat: pos.coords.latitude,
                lon: pos.coords.longitude,
                kind: "current",
            };
            from.value = place;
            fromQuery.value = place.name;
            field.value = "to";
            locating.value = false;
            trackEvent("planner_use_my_location");
        },
        () => { locating.value = false; },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
}

function submit() {
    if (!ready.value || !from.value || !to.value) return;
    trackEvent("planner_searched", { from: from.value.name, to: to.value.name });
    const query: Record<string, string | number> = {
        fromLat: from.value.lat,
        fromLon: from.value.lon,
        fromName: from.value.name,
        toLat: to.value.lat,
        toLon: to.value.lon,
        toName: to.value.name,
    };
    if (timeMode.value !== "now" && departDateTime.value) {
        query.time = new Date(departDateTime.value).toISOString();
        query.arriveBy = timeMode.value === "arrive" ? "1" : "0";
        query.timeMode = timeMode.value;
    }
    router.push({ name: "ruta-resultados", query });
}

onMounted(async () => {
    saved.value = await getSavedPlaces();
    recent.value = getRecentPlaces();

    const q = route.query;
    const num = (v: unknown) => parseFloat(String(v));
    const isCoord = (v: unknown) => isFinite(num(v));

    const hasFrom = typeof q.from === "string" && q.from.length > 0;

    if (hasFrom && q.from !== "mi-ubicacion" && isCoord(q.fromLat) && isCoord(q.fromLon)) {
        // Origen concreto (p.ej. al volver desde resultados): lo preservamos.
        from.value = { id: "prefill", name: String(q.from), detail: "", lat: num(q.fromLat), lon: num(q.fromLon), kind: "poi" };
        fromQuery.value = String(q.from);
        field.value = q.field === "from" ? "from" : "to";
    } else if (q.from === "mi-ubicacion" || !hasFrom) {
        // Por defecto, el origen es la ubicación actual del usuario.
        field.value = "to";
        useMyLocation();
    } else if (q.field === "to") {
        field.value = "to";
    }

    if (typeof q.to === "string" && q.to.length > 0) {
        const name = String(q.to);
        to.value = isCoord(q.toLat) && isCoord(q.toLon)
            ? { id: "prefill-to", name, detail: "", lat: num(q.toLat), lon: num(q.toLon), kind: "poi" }
            : { id: "prefill-to", name, detail: "", lat: 0, lon: 0, kind: "poi" };
        toQuery.value = name;
    }

    if (typeof q.time === "string" && q.time.length > 0) {
        departDateTime.value = isoToLocalInput(String(q.time));
        timeMode.value = q.arriveBy === "1" || q.arriveBy === "true" ? "arrive" : "depart";
    }
});

function isoToLocalInput(iso: string): string {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
</script>

<template>
    <main class="relative h-dvh overflow-y-auto no-scrollbar bg-slate-50 text-slate-900 pb-28">
        <header class="sticky top-0 z-30 bg-gradient-to-br from-primary to-primary-glow text-white rounded-b-3xl shadow-lg shadow-primary/20">
            <div class="px-4 pt-5 pb-5">
                <div class="flex items-center gap-2">
                    <button @click="router.back()" class="h-9 w-9 -ml-1 grid place-items-center rounded-full hover:bg-white/15 transition-colors cursor-pointer" :aria-label="t('common.back')">
                        <span class="material-symbols-outlined text-[22px]">arrow_back</span>
                    </button>
                    <h1 class="text-base font-bold tracking-tight">{{ t('planner.title') }}</h1>
                </div>

                <!-- Origen / destino -->
                <div class="mt-4 flex items-stretch gap-2">
                    <div class="flex-1 space-y-2">
                        <div class="relative">
                            <span class="absolute left-4 top-1/2 -translate-y-1/2 text-primary/70">
                                <span class="material-symbols-outlined text-[16px]">trip_origin</span>
                            </span>
                            <input
                                v-model="fromQuery"
                                :placeholder="t('planner.origin')"
                                @focus="field = 'from'"
                                class="w-full h-11 pl-10 pr-10 rounded-2xl bg-white/95 text-slate-900 placeholder:text-slate-400 text-sm font-semibold shadow-sm outline-none transition-all focus:ring-2 focus:ring-white/70"
                            />
                            <button
                                v-if="fromQuery"
                                @click="fromQuery = ''; from = null"
                                :aria-label="t('lines.clearSearch')"
                                class="absolute right-3 top-1/2 -translate-y-1/2 h-6 w-6 grid place-items-center rounded-full bg-slate-200 text-slate-500 hover:bg-slate-300 cursor-pointer"
                            >
                                <span class="material-symbols-outlined text-[14px]">close</span>
                            </button>
                        </div>
                        <div class="relative">
                            <span class="absolute left-4 top-1/2 -translate-y-1/2 text-primary/70">
                                <span class="material-symbols-outlined text-[16px]">stop_circle</span>
                            </span>
                            <input
                                v-model="toQuery"
                                :placeholder="t('planner.selectDestination')"
                                @focus="field = 'to'"
                                class="w-full h-11 pl-10 pr-10 rounded-2xl bg-white/95 text-slate-900 placeholder:text-slate-400 text-sm font-semibold shadow-sm outline-none transition-all focus:ring-2 focus:ring-white/70"
                            />
                            <button
                                v-if="toQuery"
                                @click="toQuery = ''; to = null"
                                :aria-label="t('lines.clearSearch')"
                                class="absolute right-3 top-1/2 -translate-y-1/2 h-6 w-6 grid place-items-center rounded-full bg-slate-200 text-slate-500 hover:bg-slate-300 cursor-pointer"
                            >
                                <span class="material-symbols-outlined text-[14px]">close</span>
                            </button>
                        </div>
                    </div>
                    <button
                        @click="swap"
                        :aria-label="t('planner.swap')"
                        class="shrink-0 w-11 rounded-2xl bg-white/15 hover:bg-white/25 grid place-items-center transition-colors cursor-pointer"
                    >
                        <span class="material-symbols-outlined text-[18px]">swap_vert</span>
                    </button>
                </div>

                <button
                    @click="useMyLocation"
                    :disabled="locating"
                    class="mt-3 inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-white text-primary text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-60"
                >
                    <span class="material-symbols-outlined text-[14px]">my_location</span>
                    {{ t('planner.useMyLocation') }}
                </button>

                <!-- Hora de salida/llegada -->
                <div class="mt-3 flex items-center gap-2">
                    <button
                        @click="timeMode = 'now'"
                        :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap border cursor-pointer', timeMode === 'now' ? 'bg-white text-primary border-white shadow-sm' : 'bg-white/15 text-white border-transparent hover:bg-white/25']"
                    >
                        {{ t('planner.now') }}
                    </button>
                    <button
                        @click="timeMode = 'depart'"
                        :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap border cursor-pointer', timeMode === 'depart' ? 'bg-white text-primary border-white shadow-sm' : 'bg-white/15 text-white border-transparent hover:bg-white/25']"
                    >
                        {{ t('planner.departAtTime') }}
                    </button>
                    <button
                        @click="timeMode = 'arrive'"
                        :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap border cursor-pointer', timeMode === 'arrive' ? 'bg-white text-primary border-white shadow-sm' : 'bg-white/15 text-white border-transparent hover:bg-white/25']"
                    >
                        {{ t('planner.arriveAtTime') }}
                    </button>
                </div>
                <input
                    v-if="timeMode !== 'now'"
                    v-model="departDateTime"
                    type="datetime-local"
                    class="mt-2 w-full h-10 px-3 rounded-xl bg-white/95 text-slate-900 text-sm font-medium outline-none focus:ring-2 focus:ring-white/70"
                />
            </div>
        </header>

        <section class="px-4 mt-4">
            <template v-if="results.length || searching">
                <div class="flex items-center gap-2 mb-2">
                    <span class="material-symbols-outlined text-[16px] text-primary">search</span>
                    <h2 class="text-xs font-bold uppercase tracking-[0.16em] text-primary">{{ t('planner.suggestions') }}</h2>
                    <div class="flex-1 h-px bg-slate-200/70" />
                </div>
                <p v-if="searching" class="py-6 text-center text-sm text-slate-500">{{ t('common.loading') }}…</p>
                <p v-else-if="!results.length" class="py-10 text-center text-sm text-slate-500">{{ t('planner.noResults') }}</p>
                <ul v-else class="space-y-2">
                    <li v-for="p in results" :key="p.id">
                        <button @click="pick(p)" class="w-full text-left flex items-center gap-3 p-3 rounded-2xl bg-white border border-slate-200/70 hover:border-primary/40 hover:shadow-md hover:shadow-primary/5 transition-all active:scale-[0.99] cursor-pointer">
                            <span class="shrink-0 h-10 w-10 grid place-items-center rounded-xl bg-primary/10 text-primary">
                                <span class="material-symbols-outlined text-[18px]">{{ placeIcon(p) }}</span>
                            </span>
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-semibold truncate leading-tight">{{ p.name }}</span>
                                <span class="block text-xs text-slate-500 truncate mt-0.5">{{ p.detail }}</span>
                            </span>
                        </button>
                    </li>
                </ul>
            </template>

            <template v-else>
                <div class="flex items-center gap-2 mb-2">
                    <span class="material-symbols-outlined text-[16px] text-primary">bookmark</span>
                    <h2 class="text-xs font-bold uppercase tracking-[0.16em] text-primary">{{ t('planner.saved') }}</h2>
                    <div class="flex-1 h-px bg-slate-200/70" />
                </div>
                <ul class="space-y-2">
                    <li v-for="p in saved" :key="p.id">
                        <button @click="pick(p)" class="w-full text-left flex items-center gap-3 p-3 rounded-2xl bg-white border border-slate-200/70 hover:border-primary/40 transition-all active:scale-[0.99] cursor-pointer">
                            <span class="shrink-0 h-10 w-10 grid place-items-center rounded-xl bg-primary/10 text-primary">
                                <span class="material-symbols-outlined text-[18px]">star</span>
                            </span>
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-semibold truncate leading-tight">{{ p.name }}</span>
                                <span class="block text-xs text-slate-500 truncate mt-0.5">{{ p.detail }}</span>
                            </span>
                        </button>
                    </li>
                    <li v-if="!saved.length" class="py-4 text-center text-xs text-slate-400">{{ t('planner.noSaved') }}</li>
                </ul>

                <div v-if="recent.length" class="mt-5">
                    <div class="flex items-center gap-2 mb-2">
                        <span class="material-symbols-outlined text-[16px] text-primary">history</span>
                        <h2 class="text-xs font-bold uppercase tracking-[0.16em] text-primary">{{ t('planner.recent') }}</h2>
                        <div class="flex-1 h-px bg-slate-200/70" />
                    </div>
                    <ul class="space-y-2">
                        <li v-for="p in recent" :key="p.id">
                            <button @click="pick(p)" class="w-full text-left flex items-center gap-3 p-3 rounded-2xl bg-white border border-slate-200/70 hover:border-primary/40 transition-all active:scale-[0.99] cursor-pointer">
                                <span class="shrink-0 h-10 w-10 grid place-items-center rounded-xl bg-primary/10 text-primary">
                                    <span class="material-symbols-outlined text-[18px]">history</span>
                                </span>
                                <span class="flex-1 min-w-0">
                                    <span class="block text-sm font-semibold truncate leading-tight">{{ p.name }}</span>
                                    <span class="block text-xs text-slate-500 truncate mt-0.5">{{ p.detail }}</span>
                                </span>
                            </button>
                        </li>
                    </ul>
                </div>

                <div class="mt-5">
                    <div class="flex items-center gap-2 mb-2">
                        <span class="material-symbols-outlined text-[16px] text-primary">location_on</span>
                        <h2 class="text-xs font-bold uppercase tracking-[0.16em] text-primary">{{ t('planner.suggested') }}</h2>
                        <div class="flex-1 h-px bg-slate-200/70" />
                    </div>
                    <ul class="space-y-2">
                        <li v-for="p in SUGGESTED_PLACES" :key="p.id">
                            <button @click="pick(p)" class="w-full text-left flex items-center gap-3 p-3 rounded-2xl bg-white border border-slate-200/70 hover:border-primary/40 transition-all active:scale-[0.99] cursor-pointer">
                                <span class="shrink-0 h-10 w-10 grid place-items-center rounded-xl bg-primary/10 text-primary">
                                    <span class="material-symbols-outlined text-[18px]">{{ p.kind === 'stop' ? 'stop_circle' : 'location_on' }}</span>
                                </span>
                                <span class="flex-1 min-w-0">
                                    <span class="block text-sm font-semibold truncate leading-tight">{{ p.name }}</span>
                                    <span class="block text-xs text-slate-500 truncate mt-0.5">{{ p.detail }}</span>
                                </span>
                            </button>
                        </li>
                    </ul>
                </div>
            </template>
        </section>

        <!-- CTA -->
        <div class="fixed bottom-[88px] inset-x-0 z-30 px-4 pb-3 pt-4 bg-gradient-to-t from-slate-50 via-slate-50 to-transparent">
            <button
                @click="submit"
                :disabled="!ready"
                class="w-full h-12 rounded-2xl bg-primary text-white text-sm font-bold shadow-lg shadow-primary/25 transition-all active:scale-[0.99] disabled:opacity-40 disabled:shadow-none cursor-pointer"
            >
                {{ t('planner.seeRoutes') }}
            </button>
        </div>
    </main>
</template>
