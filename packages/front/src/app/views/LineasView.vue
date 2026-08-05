<script setup lang="ts">
import { api, type Line, type Alert } from "../api";
import { getAllFavoriteLines } from "../favorites";
import { getLineColor } from "../../lib/line-colors";
import { trackEvent } from "../../lib/umami";
import { useWebSocket } from "../../composables/useWebSocket";
import { useI18n } from "vue-i18n";
import Skeleton from "boneyard-js/vue";

const { t } = useI18n();
const search = ref("");
const activeCompany = ref<string | null>(null);
const alertLines = ref<Set<string>>(new Set());
const linesLoading = ref(true);

const route = useRoute();
const router = useRouter();
const { connect } = useWebSocket();

const lines = ref<Line[]>([]);

const companies = computed(() => {
    return Array.from(new Set(lines.value.map((l) => l.company)));
});

const filteredLines = computed(() => {
    let result = lines.value;
    if (activeCompany.value) {
        result = result.filter((l) => l.company === activeCompany.value);
    }
    if (search.value) {
        const q = search.value.toLowerCase();
        const displayCode = (l: Line) => l.customCode || l.code;
        const displayName = (l: Line) => l.customDescription || l.description;
        result = result.filter((l) => displayCode(l).toLowerCase().includes(q) || displayName(l).toLowerCase().includes(q) || (l.company && l.company.toLowerCase().includes(q)));
    }
    return result;
});

const groupedLines = computed(() => {
    const map = new Map<string, Line[]>();
    for (const l of filteredLines.value) {
        const company = l.company || t('lines.other');
        if (!map.has(company)) map.set(company, []);
        map.get(company)!.push(l);
    }
    return Array.from(map.entries());
});

function saveLineasState() {
    const main = document.querySelector("main");
    if (main) sessionStorage.setItem("lineas-scroll", String(main.scrollTop));
    sessionStorage.setItem("lineas-filter", JSON.stringify({ company: activeCompany.value, query: search.value }));
}

function goToLine(code: string) {
    saveLineasState();
    const q = search.value.trim();
    if (q) trackEvent("line_search_result_clicked", { query: q, line: code, results: filteredLines.value.length });
    trackEvent("line_selected", { line: code, company: lines.value.find((l) => l.code === code)?.company || "unknown" });
    router.push({ path: `/lineas/${code}` });
}

onBeforeUnmount(() => {
    saveLineasState();
});

watch(activeCompany, (val) => {
    if (val) trackEvent("line_company_filtered", { company: val });
});

let searchDebounce: ReturnType<typeof setTimeout> | null = null;
watch(search, (val) => {
    if (searchDebounce) clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
        const q = val.trim();
        if (q) trackEvent("line_search", { query: q, results: filteredLines.value.length });
    }, 800);
});

async function loadLines() {
    linesLoading.value = true;
    const data = await api<Line[]>("/api/lines");
    if (data) lines.value = data;
    linesLoading.value = false;
}

onMounted(async () => {
    connect();
    const [data, alerts] = await Promise.all([
        api<Line[]>("/api/lines"),
        api<Alert[]>("/api/alerts"),
        getAllFavoriteLines(),
    ]);
    if (data) lines.value = data;
    if (alerts) alertLines.value = new Set(alerts.flatMap((a) => a.affectedLines));
    linesLoading.value = false;
    trackEvent("line_directory_viewed", { lines: data?.length ?? 0, companies: new Set(data?.map((l) => l.company)).size });

    const savedFilter = sessionStorage.getItem("lineas-filter");
    if (savedFilter) {
        try {
            const { company, query } = JSON.parse(savedFilter);
            if (company) activeCompany.value = company;
            if (query) search.value = query;
        } catch {}
        sessionStorage.removeItem("lineas-filter");
    }

    nextTick(() => {
        const saved = sessionStorage.getItem("lineas-scroll");
        if (saved) {
            const main = document.querySelector("main");
            if (main) main.scrollTop = parseInt(saved, 10);
            sessionStorage.removeItem("lineas-scroll");
        }
    });
});
</script>

<template>
    <main class="h-dvh overflow-y-auto bg-slate-50 text-slate-900 pb-4 no-scrollbar">
        <!-- Header with gradient -->
        <header class="sticky top-0 z-30 bg-gradient-to-br from-primary to-primary-glow text-white rounded-b-3xl shadow-lg shadow-primary/20">
            <div class="px-5 pt-8 pb-5">
                <p class="text-xs font-medium uppercase tracking-[0.18em] text-white/70">
                    {{ t('app.transport') }}
                </p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight">{{ t('lines.title') }}</h1>

                <!-- Search -->
                <div class="mt-4 relative">
                    <span class="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 text-[18px] text-primary/60">search</span>
                    <input
                        v-model="search"
                        :placeholder="t('lines.searchPlaceholder')"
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

                <!-- Company chips -->
                <div class="mt-4 -mx-5 px-5 flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    <button
                        :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap', !activeCompany ? 'bg-white text-primary shadow-sm' : 'bg-white/15 text-white hover:bg-white/25']"
                        @click="activeCompany = null"
                    >
                        {{ t('common.all') }}
                    </button>
                    <template v-if="linesLoading">
                        <div v-for="i in 4" :key="i" class="shrink-0 h-8 w-20 rounded-full bg-white/30 animate-pulse" />
                    </template>
                    <template v-else>
                        <button
                            v-for="c in companies"
                            :key="c"
                            :class="['shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap', activeCompany === c ? 'bg-white text-primary shadow-sm' : 'bg-white/15 text-white hover:bg-white/25']"
                            @click="activeCompany = activeCompany === c ? null : c"
                        >
                            {{ c }}
                        </button>
                    </template>
                </div>
            </div>
        </header>

        <!-- List -->
        <section class="px-4 mt-4">
            <div v-if="linesLoading" class="space-y-2" aria-busy="true" :aria-label="t('lines.loadingLines')">
                <div v-for="j in 3" :key="j" class="space-y-2">
                    <div class="-mx-4 px-4 py-2 bg-slate-50/85 backdrop-blur-md animate-pulse">
                        <div class="flex items-center gap-2">
                            <div class="h-1.5 w-1.5 rounded-full bg-slate-200" />
                            <div class="h-4 w-24 bg-slate-200 rounded" />
                            <div class="h-3 w-12 bg-slate-200 rounded ml-auto" />
                        </div>
                    </div>
                    <div v-for="i in 2" :key="i" class="flex items-center gap-3 p-3 rounded-2xl bg-white border border-slate-200/70 animate-pulse">
                        <div class="shrink-0 h-12 min-w-12 rounded-xl bg-slate-200" />
                        <div class="flex-1 min-w-0 space-y-1">
                            <div class="h-4 w-3/4 bg-slate-200 rounded" />
                            <div class="h-3 w-1/2 bg-slate-200 rounded" />
                        </div>
                        <div class="shrink-0 h-9 w-9 rounded-full bg-slate-200" />
                    </div>
                </div>
            </div>
            <div v-else-if="lines.length === 0" class="text-center py-16 text-slate-500 text-sm">
                {{ t('lines.noLines') }}
            </div>
            <div v-else-if="groupedLines.length === 0" class="text-center py-16 text-slate-500 text-sm">
                {{ t('lines.noMatches') }}
            </div>

            <div v-for="[company, groupLines] in groupedLines" :key="company" class="mb-4">
                <!-- Sticky section header -->
                <div class="sticky top-[188px] z-20 -mx-4 px-4 py-2 bg-slate-50/85 backdrop-blur-md">
                    <div class="flex items-center gap-2">
                        <span class="h-1.5 w-1.5 rounded-full bg-primary" />
                        <h2 class="text-xs font-bold uppercase tracking-[0.16em] text-primary">{{ company }}</h2>
                        <span class="text-xs font-medium text-slate-500">· {{ groupLines.length }}</span>
                        <div class="flex-1 h-px bg-slate-200/70 ml-1" />
                    </div>
                </div>

                <ul class="mt-2 space-y-2">
                    <li v-for="line in groupLines" :key="line.code">
                        <button
                            @click="goToLine(line.code)"
                            class="w-full text-left group flex items-center gap-3 p-3 rounded-2xl bg-white border border-slate-200/70 hover:border-primary/40 hover:shadow-md hover:shadow-primary/5 transition-all active:scale-[0.99]"
                        >
                            <!-- Code badge -->
                            <div
                                class="shrink-0 h-12 min-w-12 px-2 rounded-xl grid place-items-center text-white font-bold text-sm shadow-sm"
                                :style="{ backgroundColor: getLineColor(line.code) }"
                            >
                                {{ line.customCode || line.code }}
                            </div>

                            <!-- Name + meta -->
                            <div class="flex-1 min-w-0">
                                <p class="font-semibold text-sm text-slate-900 truncate leading-tight">
                                    {{ line.customDescription || line.description }}
                                </p>
                                <p v-if="alertLines.has(line.code)" class="mt-0.5 text-xs text-amber-700/80 truncate">
                                    {{ t('lines.withIncident') }}
                                </p>
                                <p v-else class="mt-0.5 text-xs text-slate-500 truncate">
                                    {{ line.company }}
                                </p>
                            </div>

                            <!-- Trailing icon -->
                            <div v-if="alertLines.has(line.code)" class="shrink-0 h-9 w-9 grid place-items-center rounded-full" style="background-color: color-mix(in srgb, #f59e0b 25%, transparent)">
                                <span class="material-symbols-outlined text-amber-600 text-lg">warning</span>
                            </div>
                            <div v-else class="shrink-0 h-9 w-9 grid place-items-center rounded-full bg-primary/10 text-primary group-hover:bg-primary group-hover:text-white transition-colors">
                                <span class="material-symbols-outlined text-lg">chevron_right</span>
                            </div>
                        </button>
                    </li>
                </ul>
            </div>
        </section>
        <div class="h-24"></div>
    </main>
</template>
