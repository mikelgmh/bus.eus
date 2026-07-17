<script setup lang="ts">
import { api, type Line, type Alert } from "../api";
import { getAllFavoriteLines } from "../favorites";
import { getLineColor } from "../../lib/line-colors";

const search = ref("");
const favoriteCodes = ref<Set<string>>(new Set());
const activeFilter = ref<string>("todas");
const alertLines = ref<Set<string>>(new Set());

const route = useRoute();
const router = useRouter();

const companyQuery = computed(() => {
    if (activeFilter.value === "bizkaibus") return "bizkaibus";
    if (activeFilter.value === "bilbobus") return "bilbobus";
    if (activeFilter.value === "kbus") return "kbus";
    return undefined;
});

const lines = ref<Line[]>([]);

const filteredLines = computed(() => {
    let result = lines.value;
    if (activeFilter.value === "favoritas") {
        result = result.filter((l) => favoriteCodes.value.has(l.code));
    }
    if (search.value) {
        const q = search.value.toLowerCase();
        const displayCode = (l: Line) => l.customCode || l.code;
        const displayName = (l: Line) => l.customDescription || l.description;
        result = result.filter((l) => displayCode(l).toLowerCase().includes(q) || displayName(l).toLowerCase().includes(q));
    }
    return result;
});

const companyOrder = ["bizkaibus", "bilbobus", "kbus"];

const companyNames: Record<string, string> = {
    bizkaibus: "Bizkaibus",
    bilbobus: "Bilbobus",
    kbus: "Kbus",
};

const groupedLines = computed(() => {
    const groups = new Map<string, Line[]>();
    for (const l of filteredLines.value) {
        const company = l.company || "otras";
        if (!groups.has(company)) groups.set(company, []);
        groups.get(company)!.push(l);
    }
    const sorted = Array.from(groups.entries()).sort(([a], [b]) => {
        const ia = companyOrder.indexOf(a);
        const ib = companyOrder.indexOf(b);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    return sorted;
});

function goToLine(code: string) {
    const filter = activeFilter.value !== "todas" ? activeFilter.value : undefined;
    router.push({ path: `/lineas/${code}`, query: filter ? { filter } : undefined });
}

async function loadLines() {
    const company = companyQuery.value;
    const url = company ? `/api/lines?company=${company}` : "/api/lines";
    const data = await api<Line[]>(url);
    if (data) lines.value = data;
}

async function loadFavorites() {
    const faves = await getAllFavoriteLines();
    favoriteCodes.value = new Set(faves.map((f) => f.code));
}

watch(activeFilter, async (val) => {
    router.replace({ query: val !== "todas" ? { filter: val } : undefined });
    await loadLines();
});

onMounted(async () => {
    if (route.query.filter === "favoritas" || route.query.filter === "bilbobus" || route.query.filter === "kbus" || route.query.filter === "bizkaibus") {
        activeFilter.value = route.query.filter as string;
    }
    const company = companyQuery.value;
    const url = company ? `/api/lines?company=${company}` : "/api/lines";
    const [data, alerts] = await Promise.all([
        api<Line[]>(url),
        api<Alert[]>("/api/alerts"),
        loadFavorites(),
    ]);
    if (data) lines.value = data;
    if (alerts) alertLines.value = new Set(alerts.flatMap((a) => a.affectedLines));
});
</script>

<template>
    <div class="h-dvh overflow-hidden flex flex-col">
    <div class="h-12 w-full shrink-0 bg-background-ios"></div>

    <header class="px-4 pb-2 bg-background-ios shrink-0 z-10">
        <div class="flex items-center justify-between mb-4">
            <h1 class="text-3xl font-bold tracking-tight text-slate-900">Líneas</h1>
            <button class="p-2 rounded-full hover:bg-black/5 transition-colors">
                <span class="material-symbols-outlined text-slate-900 text-[28px]">tune</span>
            </button>
        </div>

        <div class="relative w-full">
            <div class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <span class="material-symbols-outlined text-slate-500">search</span>
            </div>
            <input v-model="search" class="block w-full rounded-xl border-none bg-slate-200/60 py-2.5 pl-10 pr-4 text-base text-slate-900 placeholder:text-slate-500 focus:ring-2 focus:ring-primary focus:outline-none transition-all" placeholder="Buscar por número o destino..." type="text" />
        </div>

        <div class="flex gap-2.5 mt-4 pb-1 overflow-x-auto no-scrollbar">
            <button @click="activeFilter = 'todas'" :class="['flex h-8 shrink-0 items-center justify-center gap-x-2 rounded-full px-4 shadow-sm active:scale-95 transition-transform', activeFilter === 'todas' ? 'bg-primary text-white' : 'bg-white border border-slate-200 text-slate-700']">
                <span class="text-sm font-semibold">Todas</span>
            </button>
            <button @click="activeFilter = 'bizkaibus'" :class="['flex h-8 shrink-0 items-center justify-center gap-x-2 rounded-full px-4 shadow-sm active:scale-95 transition-transform', activeFilter === 'bizkaibus' ? 'bg-primary text-white' : 'bg-white border border-slate-200 text-slate-700']">
                <span class="text-sm font-medium">Bizkaibus</span>
            </button>
            <button @click="activeFilter = 'bilbobus'" :class="['flex h-8 shrink-0 items-center justify-center gap-x-2 rounded-full px-4 shadow-sm active:scale-95 transition-transform', activeFilter === 'bilbobus' ? 'bg-primary text-white' : 'bg-white border border-slate-200 text-slate-700']">
                <span class="text-sm font-medium">Bilbobus</span>
            </button>
            <button @click="activeFilter = 'kbus'" :class="['flex h-8 shrink-0 items-center justify-center gap-x-2 rounded-full px-4 shadow-sm active:scale-95 transition-transform', activeFilter === 'kbus' ? 'bg-primary text-white' : 'bg-white border border-slate-200 text-slate-700']">
                <span class="text-sm font-medium">Kbus</span>
            </button>
            <button @click="activeFilter = 'favoritas'" :class="['flex h-8 shrink-0 items-center justify-center gap-x-2 rounded-full px-4 shadow-sm active:scale-95 transition-transform', activeFilter === 'favoritas' ? 'bg-primary text-white' : 'bg-white border border-slate-200 text-slate-700']">
                <span class="text-sm font-medium">Favoritas</span>
            </button>
        </div>
    </header>

    <main class="flex-1 overflow-y-auto no-scrollbar">
        <div v-if="lines.length === 0" class="flex flex-col items-center justify-center py-20 text-slate-400">
            <span class="material-symbols-outlined text-5xl mb-4">directions_bus_off</span>
            <p class="text-base font-medium">No se pudieron cargar las líneas</p>
        </div>
        <div v-else-if="groupedLines.length === 0" class="flex flex-col items-center justify-center py-20 text-slate-400">
            <span class="material-symbols-outlined text-5xl mb-4">search_off</span>
            <p class="text-base font-medium">Sin resultados</p>
        </div>

        <section v-for="[company, groupLines] in groupedLines" :key="company" class="mb-4">
            <!-- Sticky Header -->
            <div class="sticky top-0 z-40 bg-slate-50/95 backdrop-blur-md px-4 py-2 border-b border-slate-100 flex justify-between items-center">
                <h3 class="text-sm font-bold text-slate-900">{{ companyNames[company] || company }}</h3>
                <span class="text-xs text-slate-500">{{ groupLines.length }} línea{{ groupLines.length !== 1 ? 's' : '' }}</span>
            </div>
            <div class="flex flex-col">
                <button v-for="line in groupLines" :key="line.code" @click="goToLine(line.code)" class="w-full flex items-center gap-4 px-4 py-4 border-b border-slate-100 hover:bg-slate-50 active:bg-slate-100 transition-colors text-left group">
                    <div class="w-14 h-12 rounded-xl flex items-center justify-center text-white font-black text-sm shadow-sm shrink-0" :style="{ backgroundColor: getLineColor(line.code) }">
                        {{ line.customCode || line.code }}
                    </div>
                    <div class="flex-1 min-w-0">
                        <h4 class="text-sm font-bold text-slate-900 truncate">{{ line.customDescription || line.description }}</h4>
                        <p class="text-xs text-slate-500 truncate">{{ line.operator ?? '' }}</p>
                    </div>
                    <div class="flex flex-col items-end gap-1 shrink-0">
                        <span v-if="alertLines.has(line.code)" class="material-symbols-outlined text-amber-500 text-lg" style="font-variation-settings:'FILL' 1">warning</span>
                        <span v-else class="material-symbols-outlined text-slate-300 group-hover:text-primary transition-colors text-xl">chevron_right</span>
                    </div>
                </button>
            </div>
        </section>

        <div class="h-10"></div>
    </main>
</div>
</template>
