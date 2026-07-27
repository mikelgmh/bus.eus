<script setup lang="ts">
import { ref, watch, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";
import { MapPin, Plus, Search } from "lucide-vue-next";

interface Stop {
    id: string;
    code: string;
    name: string;
    company: string | null;
    zone: string;
    lines: string[];
}

const stops = ref<Stop[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);
const search = ref("");
const page = ref(1);
const limit = 20;
const totalPages = ref(1);
const total = ref(0);

async function getToken() {
    const { data: session } = await authClient.getSession();
    return session?.session?.token as string | undefined;
}

async function loadStops() {
    loading.value = true;
    error.value = null;
    try {
        const token = await getToken();
        if (!token) {
            error.value = "Sesión no válida";
            return;
        }
        const params = new URLSearchParams({ page: String(page.value), limit: String(limit) });
        if (search.value.trim()) params.set("search", search.value.trim());
        const res = await fetch(`${API_URL}/api/admin/stops-with-lines?${params}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(`Error ${res.status}`);
        const json = await res.json();
        stops.value = json.data ?? [];
        totalPages.value = json.totalPages ?? 1;
        total.value = json.total ?? 0;
    } catch (e) {
        error.value = "No se pudieron cargar las paradas";
        stops.value = [];
    } finally {
        loading.value = false;
    }
}

let searchTimeout: ReturnType<typeof setTimeout> | null = null;
watch(search, () => {
    page.value = 1;
    if (searchTimeout) clearTimeout(searchTimeout);
    searchTimeout = setTimeout(loadStops, 300);
});

watch(page, loadStops);

onMounted(loadStops);
</script>

<template>
    <div class="p-6 lg:p-8 space-y-6">
        <header class="flex flex-wrap items-end justify-between gap-4">
            <div>
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-admin-primary">Red</p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight text-admin-foreground">Paradas</h1>
                <p class="text-sm text-admin-muted-foreground">Consulta y edita las paradas de todas las compañías.</p>
            </div>
            <button
                @click="() => alert('Próximamente')"
                class="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-admin-primary text-admin-primary-foreground text-sm font-semibold shadow-sm hover:opacity-90 transition-opacity cursor-pointer"
            >
                <Plus class="h-4 w-4" /> Nueva parada
            </button>
        </header>

        <div class="bg-admin-card border border-admin-border/70 rounded-2xl shadow-sm p-4">
            <div class="relative max-w-md mb-4">
                <Search class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-admin-muted-foreground" />
                <input
                    v-model="search"
                    placeholder="Buscar parada por ID, nombre o compañía"
                    class="w-full h-10 pl-10 pr-3 rounded-xl bg-admin-muted/60 text-sm text-admin-foreground placeholder:text-admin-muted-foreground outline-none focus:ring-2 focus:ring-admin-primary/30 border border-transparent"
                />
            </div>

            <div v-if="loading" class="py-12 text-center text-admin-muted-foreground text-sm">Cargando paradas...</div>
            <div v-else-if="error" class="py-12 text-center text-admin-destructive text-sm">{{ error }}</div>
            <div v-else-if="!stops.length" class="py-12 text-center text-admin-muted-foreground text-sm">No se encontraron paradas.</div>

            <div v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                <div
                    v-for="stop in stops"
                    :key="stop.id"
                    class="p-4 rounded-xl border border-admin-border/70 hover:border-admin-primary/40 hover:shadow-md hover:shadow-admin-primary/5 transition-all"
                >
                    <div class="flex items-start gap-3">
                        <div class="h-10 w-10 rounded-xl bg-admin-primary-soft text-admin-primary grid place-items-center shrink-0">
                            <MapPin class="h-5 w-5" />
                        </div>
                        <div class="flex-1 min-w-0">
                            <div class="flex items-center justify-between gap-2">
                                <p class="font-semibold text-sm truncate text-admin-foreground">{{ stop.name }}</p>
                                <span class="text-[10px] font-bold text-admin-muted-foreground">#{{ stop.code }}</span>
                            </div>
                            <p class="text-xs text-admin-muted-foreground">{{ stop.company || "—" }} · Zona {{ stop.zone || "A" }}</p>
                            <div v-if="stop.lines?.length" class="mt-2 flex flex-wrap gap-1">
                                <span
                                    v-for="code in stop.lines"
                                    :key="code"
                                    class="px-1.5 py-0.5 rounded-md bg-admin-primary text-admin-primary-foreground text-[10px] font-bold"
                                >
                                    {{ code }}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div v-if="stops.length" class="flex items-center justify-between mt-5 pt-4 border-t border-admin-border/70 text-sm">
                <p class="text-admin-muted-foreground">
                    Mostrando <span class="font-medium text-admin-foreground">{{ stops.length }}</span> de <span class="font-medium text-admin-foreground">{{ total }}</span> paradas
                </p>
                <div class="flex items-center gap-2">
                    <button
                        @click="page--"
                        :disabled="page <= 1"
                        class="px-3 py-1.5 rounded-lg border border-admin-border text-admin-foreground hover:bg-admin-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                        Anterior
                    </button>
                    <span class="text-admin-muted-foreground">Página {{ page }} de {{ totalPages }}</span>
                    <button
                        @click="page++"
                        :disabled="page >= totalPages"
                        class="px-3 py-1.5 rounded-lg border border-admin-border text-admin-foreground hover:bg-admin-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                        Siguiente
                    </button>
                </div>
            </div>
        </div>
    </div>
</template>
