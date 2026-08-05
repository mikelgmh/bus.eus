<script setup lang="ts">
import { getAllFavoriteStops, removeFavoriteStop, getAllFavoriteLines, removeFavoriteLine, type FavoriteStop, type FavoriteLine } from "../favorites";
import { api, type Line } from "../api";
import { useWebSocket } from "../../composables/useWebSocket";
import { trackEvent } from "../../lib/umami";
import { useI18n } from "vue-i18n";
import NearbyLineCard, { type NearbyLineEntry } from "./NearbyLineCard.vue";
import { getLineColor } from "../../lib/line-colors";
import Modal from "../../components/ui/modals/Modal.vue";

const { t } = useI18n();
const { fetchTimesWithFallback } = useWebSocket();

const favoriteStops = ref<FavoriteStop[]>([]);
const favoriteLines = ref<FavoriteLine[]>([]);
const activeTab = ref<"stops" | "lines">("stops");
const search = ref("");
const activeCompany = ref<string | null>(null);
const stopTimesMap = ref<Map<string, Array<{ minutes: number[]; destiny: string; line: string }>>>(new Map());
const stopTimesLoading = ref<Set<string>>(new Set());
const cleanupFns: Array<() => void> = [];
const lineCompanyMap = ref<Map<string, string>>(new Map());
const loading = ref(true);
const confirmRemove = ref<{ type: "stop" | "line"; code: string; name: string } | null>(null);

const router = useRouter();

async function loadFavorites() {
    loading.value = true;
    const [stops, lines, allLines] = await Promise.all([
        getAllFavoriteStops(),
        getAllFavoriteLines(),
        api<Line[]>("/api/lines"),
    ]);

    // Build line -> company map
    if (allLines) {
        const map = new Map<string, string>();
        for (const l of allLines) map.set(l.code, l.company);
        lineCompanyMap.value = map;
    }

    await Promise.all(stops.map(async (s) => {
        const apiLines = await api<string[]>(`/api/stops/${s.code}/lines`);
        if (apiLines && apiLines.length > 0) s.lines = apiLines;
    }));
    favoriteStops.value = stops;
    favoriteLines.value = lines;

    // Fetch times for each favorite stop
    for (const s of stops) {
        stopTimesLoading.value.add(s.code);
        const unsub = fetchTimesWithFallback(s.code, (data: any) => {
            stopTimesMap.value.set(s.code, data as Array<{ minutes: number[]; destiny: string; line: string }>);
            stopTimesLoading.value.delete(s.code);
            stopTimesMap.value = new Map(stopTimesMap.value);
        }, 5000);
        cleanupFns.push(unsub);
    }
    stopTimesLoading.value = new Set(stopTimesLoading.value);
    loading.value = false;
}

function removeStop(code: string) {
    removeFavoriteStop(code);
    favoriteStops.value = favoriteStops.value.filter((s) => s.code !== code);
    stopTimesMap.value.delete(code);
    stopTimesMap.value = new Map(stopTimesMap.value);
    trackEvent("favorite_stop_removed", { stop: code });
}

function removeLine(code: string) {
    removeFavoriteLine(code);
    favoriteLines.value = favoriteLines.value.filter((l) => l.code !== code);
    trackEvent("favorite_line_removed", { line: code });
}

function requestRemove(type: "stop" | "line", code: string, name: string) {
    confirmRemove.value = { type, code, name };
}

function confirmRemoveItem() {
    const c = confirmRemove.value;
    if (!c) return;
    if (c.type === "stop") removeStop(c.code);
    else removeLine(c.code);
    confirmRemove.value = null;
}

const companies = computed(() => {
    if (activeTab.value === "stops") {
        const companyCodes = new Set<string>();
        for (const s of favoriteStops.value) {
            for (const lc of s.lines) {
                const company = lineCompanyMap.value.get(lc);
                if (company) companyCodes.add(company);
            }
        }
        return [...companyCodes];
    }
    return Array.from(new Set(favoriteLines.value.map((l) => l.code)));
});

const filteredStops = computed(() => {
    let result = favoriteStops.value;
    if (search.value) {
        const q = search.value.toLowerCase();
        result = result.filter((s) =>
            s.name.toLowerCase().includes(q) ||
            s.code.toLowerCase().includes(q) ||
            s.lines.some((l) => l.toLowerCase().includes(q))
        );
    }
    if (activeCompany.value) {
        result = result.filter((s) =>
            s.lines.some((lc) => lineCompanyMap.value.get(lc) === activeCompany.value)
        );
    }
    return result;
});

const filteredLines = computed(() => {
    let result = favoriteLines.value;
    if (search.value) {
        const q = search.value.toLowerCase();
        result = result.filter((l) =>
            l.name.toLowerCase().includes(q) ||
            l.code.toLowerCase().includes(q)
        );
    }
    if (activeCompany.value) {
        result = result.filter((l) => lineCompanyMap.value.get(l.code) === activeCompany.value);
    }
    return result;
});

function getStopCards(stop: FavoriteStop) {
    const stopLat = stop.latitude ?? 0;
    const stopLon = stop.longitude ?? 0;
    const times = stopTimesMap.value.get(stop.code) ?? [];
    const isLoading = stopTimesLoading.value.has(stop.code);

    // Group times by line
    const grouped = new Map<string, Array<{ minutes: number[]; destiny: string; line: string }>>();
    for (const t of times) {
        if (!grouped.has(t.line)) grouped.set(t.line, []);
        grouped.get(t.line)!.push(t);
    }

    // Use all stop lines if no times yet
    const lineCodes = grouped.size > 0 ? [...grouped.keys()] : stop.lines;

    return lineCodes.map((lc) => {
        const lineTimes = grouped.get(lc) ?? [];
        const destinations = [...new Set(lineTimes.map((t) => t.destiny))];

        const entries: NearbyLineEntry[] = destinations.length > 0
            ? destinations.map((dest) => ({
                direction: dest,
                destination: dest,
                stop: {
                    code: stop.code,
                    name: stop.name,
                    distance: 0,
                    latitude: stopLat,
                    longitude: stopLon,
                },
                times: lineTimes.filter((t) => t.destiny === dest),
                timesLoading: false,
              }))
            : [{
                direction: lc,
                destination: lc,
                stop: {
                    code: stop.code,
                    name: stop.name,
                    distance: 0,
                    latitude: stopLat,
                    longitude: stopLon,
                },
                times: null,
                timesLoading: isLoading,
              }];

        return {
            line: lc,
            displayCode: lc,
            lineName: "",
            entries,
        };
    });
}

onMounted(loadFavorites);

onUnmounted(() => {
    for (const fn of cleanupFns) fn();
});

watch(activeTab, (val) => {
    trackEvent("favorites_tab_switched", { tab: val });
});

watch(activeCompany, (val) => {
    if (val) trackEvent("favorites_company_filtered", { company: val });
});

let searchDebounce: ReturnType<typeof setTimeout> | null = null;
watch(search, (val) => {
    if (searchDebounce) clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
        const q = val.trim();
        if (q) {
            const results = activeTab.value === "stops" ? filteredStops.value.length : filteredLines.value.length;
            trackEvent("favorites_search", { query: q, tab: activeTab.value, results });
        }
    }, 800);
});
</script>

<template>
    <main class="h-dvh overflow-y-auto bg-slate-50 text-slate-900 pb-4 no-scrollbar">
        <!-- Header with gradient -->
        <header class="sticky top-0 z-30 bg-gradient-to-br from-amber-700 to-amber-500 text-white rounded-b-3xl shadow-lg shadow-amber-700/30">
            <div class="px-5 pt-8 pb-5">
                <p class="text-xs font-medium uppercase tracking-[0.18em] text-white/70">
                    {{ t('app.transport') }}
                </p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight">{{ t('favorites.title') }}</h1>

                <!-- Search -->
                <div class="mt-4 relative">
                    <span class="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 text-[18px] text-primary/60">search</span>
                    <input
                        v-model="search"
                        :placeholder="t('favorites.searchPlaceholder')"
                        class="w-full h-12 pl-11 pr-11 rounded-2xl bg-white/95 text-slate-900 placeholder:text-slate-500 text-sm font-medium shadow-sm outline-none focus:ring-2 focus:ring-white/60"
                    />
                    <button
                        v-if="search"
                        @click="search = ''"
                        class="absolute right-3 top-1/2 -translate-y-1/2 h-7 w-7 grid place-items-center rounded-full bg-slate-200 text-slate-500 hover:bg-slate-300"
                        :aria-label="t('lines.clearSearch')"
                    >
                        <span class="material-symbols-outlined text-[16px]">close</span>
                    </button>
                </div>

                <!-- Tabs + filter chips -->
                <div class="mt-4 -mx-5 px-5 flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    <button
                        :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap', activeTab === 'stops' ? 'bg-white text-primary shadow-sm' : 'bg-white/15 text-white hover:bg-white/25']"
                        @click="activeTab = 'stops'; activeCompany = null"
                    >
                        {{ t('favorites.stopsTab') }}
                    </button>
                    <button
                        :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap', activeTab === 'lines' ? 'bg-white text-primary shadow-sm' : 'bg-white/15 text-white hover:bg-white/25']"
                        @click="activeTab = 'lines'; activeCompany = null"
                    >
                        {{ t('favorites.linesTab') }}
                    </button>
                    <span class="w-px h-6 bg-white/20 self-center shrink-0" />
                    <button
                        :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap', !activeCompany ? 'bg-white text-primary shadow-sm' : 'bg-white/15 text-white hover:bg-white/25']"
                        @click="activeCompany = null"
                    >
                        {{ t('common.all') }}
                    </button>
                    <button
                        v-for="c in companies"
                        :key="c"
                        :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap', activeCompany === c ? 'bg-white text-primary shadow-sm' : 'bg-white/15 text-white hover:bg-white/25']"
                        @click="activeCompany = activeCompany === c ? null : c"
                    >
                        {{ c }}
                    </button>
                </div>
            </div>
        </header>

        <!-- Content -->
        <section class="px-4 mt-4">
            <!-- Favorite Stops -->
            <div v-if="activeTab === 'stops'">
                <!-- Skeleton -->
                <div v-if="loading" class="space-y-3" aria-busy="true">
                    <div v-for="i in 3" :key="i" class="bg-white rounded-2xl border border-slate-100 shadow-[0_4px_12px_rgba(0,0,0,0.03)] p-3 animate-pulse">
                        <div class="flex items-center justify-between mb-3 px-1">
                            <div class="flex items-center gap-2">
                                <div class="size-4 rounded-full bg-slate-200" />
                                <div class="h-4 w-32 rounded bg-slate-200" />
                                <div class="h-3 w-12 rounded bg-slate-200" />
                            </div>
                            <div class="size-5 rounded bg-slate-200" />
                        </div>
                        <div class="space-y-2">
                            <div v-for="j in 2" :key="j" class="h-[72px] rounded-2xl bg-slate-200" />
                        </div>
                    </div>
                </div>
                <div v-else-if="filteredStops.length === 0" class="flex flex-col items-center py-20 text-slate-400">
                    <span class="material-symbols-outlined text-5xl mb-3">favorite</span>
                    <p class="text-base font-medium">{{ search || activeCompany ? t('common.noResults') : t('favorites.noFavoriteStops') }}</p>
                    <p class="text-sm mt-1">{{ search || activeCompany ? t('common.tryOtherTerms') : t('favorites.addStopsHint') }}</p>
                </div>
                <div v-else v-for="stop in filteredStops" :key="stop.code" class="mb-4">
                    <div class="bg-white rounded-2xl border border-slate-100 shadow-[0_4px_12px_rgba(0,0,0,0.03)] p-3">
                        <!-- Stop header -->
                        <router-link :to="`/paradas/${stop.code}`" class="flex items-center justify-between mb-2 px-1">
                            <div class="flex items-center gap-2 min-w-0 flex-1">
                                <span class="material-symbols-outlined text-slate-400 text-[18px]">location_on</span>
                                <h3 class="font-bold text-sm text-slate-900 truncate">{{ stop.name }}</h3>
                                <span class="text-xs text-slate-400 shrink-0">{{ stop.code }}</span>
                            </div>
                            <button @click.prevent.stop="requestRemove('stop', stop.code, stop.name)" class="text-red-500 active:scale-95 transition-transform shrink-0 ml-2">
                                <span class="material-symbols-outlined text-[20px]" style="font-variation-settings:'FILL'1">favorite</span>
                            </button>
                        </router-link>

                        <!-- Line cards -->
                        <div class="space-y-2">
                            <div v-for="card in getStopCards(stop)" :key="card.line">
                            <NearbyLineCard
                                :line="card.line"
                                :display-code="card.displayCode"
                                :line-name="card.lineName"
                                :entries="card.entries"
                                :show-stop-info="false"
                                @focus-stop="() => {}"
                            />
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Favorite Lines -->
            <div v-if="activeTab === 'lines'">
                <div v-if="loading" class="space-y-3" aria-busy="true">
                    <div v-for="i in 3" :key="i" class="bg-white rounded-2xl p-4 shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 animate-pulse">
                        <div class="flex items-center gap-3">
                            <div class="h-9 w-14 rounded-lg bg-slate-200" />
                            <div class="flex-1 space-y-1.5">
                                <div class="h-4 w-48 rounded bg-slate-200" />
                                <div class="h-3 w-24 rounded bg-slate-200" />
                            </div>
                        </div>
                    </div>
                </div>
                <div v-else-if="filteredLines.length === 0" class="flex flex-col items-center py-20 text-slate-400">
                    <span class="material-symbols-outlined text-5xl mb-3">route</span>
                    <p class="text-base font-medium">{{ search || activeCompany ? t('common.noResults') : t('favorites.noFavoriteLines') }}</p>
                    <p class="text-sm mt-1">{{ search || activeCompany ? t('common.tryOtherTerms') : t('favorites.addLinesHint') }}</p>
                </div>
                <div v-else class="flex flex-col gap-3">
                    <div v-for="l in filteredLines" :key="l.code" class="bg-white rounded-2xl p-4 shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 flex items-center justify-between">
                        <router-link :to="`/lineas/${l.code}`" class="flex-1">
                            <div class="flex items-center gap-3">
                                <div class="px-3 py-1 rounded-lg text-white font-black text-sm" :style="{ backgroundColor: getLineColor(l.code) }">{{ l.code }}</div>
                                <div>
                                    <h3 class="font-bold text-base text-slate-900">{{ l.name }}</h3>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('favorites.favoriteLine') }}</p>
                                </div>
                            </div>
                        </router-link>
                        <button @click="requestRemove('line', l.code, l.name)" class="text-red-500 active:scale-95 transition-transform ml-3">
                            <span class="material-symbols-outlined" style="font-variation-settings:'FILL'1">favorite</span>
                        </button>
                    </div>
                </div>
            </div>
        </section>

        <Modal
            :is-open="confirmRemove !== null"
            :on-close="() => confirmRemove = null"
            :title="t('favorites.removeTitle', { type: confirmRemove?.type === 'stop' ? t('favorites.removeStopType') : t('favorites.removeLineType') })"
            :subtitle="confirmRemove?.name"
            max-width="max-w-sm"
        >
            <p class="text-sm text-slate-600">{{ t('favorites.removeConfirm', { type: confirmRemove?.type === 'stop' ? t('favorites.removeStopType') : t('favorites.removeLineType') }) }}</p>
            <template #footer>
                <button @click="confirmRemove = null" class="px-5 py-2.5 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer">
                    {{ t('common.cancel') }}
                </button>
                <button @click="confirmRemoveItem" class="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-red-500 hover:bg-red-600 transition-colors cursor-pointer">
                    {{ t('common.delete') }}
                </button>
            </template>
        </Modal>
        <div class="h-24"></div>
    </main>
</template>