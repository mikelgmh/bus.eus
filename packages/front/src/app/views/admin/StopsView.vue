<script setup lang="ts">
import { ref, watch, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";
import { MapPin, Plus, Search, Pencil } from "lucide-vue-next";
import Modal from "../../../components/ui/modals/Modal.vue";
import { Map as MapView, MapMarker, MarkerContent } from "../../../components/ui/map";
import type { Map as MapLibreMap } from "maplibre-gl";

interface Stop {
    id: string;
    code: string;
    name: string;
    customName: string | null;
    latitude: number | null;
    longitude: number | null;
    customLatitude: number | null;
    customLongitude: number | null;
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

const editingStop = ref<Stop | null>(null);
const showModal = ref(false);
const editCustomName = ref("");
const editLat = ref<number | null>(null);
const editLon = ref<number | null>(null);
const originalLat = ref<number | null>(null);
const originalLon = ref<number | null>(null);
const saving = ref(false);
const coordMapRef = ref<{ map: MapLibreMap | null } | null>(null);

const DEFAULT_CENTER: [number, number] = [-2.93, 43.26];

function round6(n: number): number {
    return Math.round(n * 1e6) / 1e6;
}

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

function openEdit(stop: Stop) {
    editingStop.value = stop;
    editCustomName.value = stop.customName || "";
    originalLat.value = stop.latitude;
    originalLon.value = stop.longitude;
    editLat.value = stop.customLatitude ?? stop.latitude ?? DEFAULT_CENTER[1];
    editLon.value = stop.customLongitude ?? stop.longitude ?? DEFAULT_CENTER[0];
    showModal.value = true;
}

function closeModal() {
    showModal.value = false;
    editingStop.value = null;
}

function resetAll() {
    editCustomName.value = "";
    editLat.value = originalLat.value;
    editLon.value = originalLon.value;
}

function onMarkerDrag(lngLat: { lng: number; lat: number }) {
    editLat.value = round6(lngLat.lat);
    editLon.value = round6(lngLat.lng);
}

function recenterMap() {
    const m = coordMapRef.value?.map;
    if (m && editLat.value != null && editLon.value != null) {
        m.easeTo({ center: [editLon.value, editLat.value] });
    }
}

async function saveStop() {
    if (!editingStop.value) return;
    saving.value = true;
    try {
        const token = await getToken();
        if (!token) return;
        const lat = editLat.value;
        const lon = editLon.value;
        const atOriginal = lat === originalLat.value && lon === originalLon.value;
        await fetch(`${API_URL}/api/admin/stops/${editingStop.value.code}`, {
            method: "PUT",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                customName: editCustomName.value.trim() ? editCustomName.value.trim() : null,
                customLatitude: atOriginal || lat == null ? null : lat,
                customLongitude: atOriginal || lon == null ? null : lon,
            }),
        });
        await loadStops();
        closeModal();
    } finally {
        saving.value = false;
    }
}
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
                                <p class="font-semibold text-sm truncate text-admin-foreground">{{ stop.customName || stop.name }}</p>
                                <span class="text-[10px] font-bold text-admin-muted-foreground">#{{ stop.code }}</span>
                            </div>
                            <p class="text-xs text-admin-muted-foreground">{{ stop.company || "—" }} · Zona {{ stop.zone || "A" }}</p>
                            <div v-if="stop.customLatitude != null || stop.customLongitude != null" class="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-admin-primary">
                                <MapPin class="h-3 w-3" /> Coordenadas personalizadas
                            </div>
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
                        <button
                            @click="openEdit(stop)"
                            class="h-8 w-8 grid place-items-center rounded-lg hover:bg-admin-muted text-admin-muted-foreground transition-colors cursor-pointer shrink-0"
                            aria-label="Editar parada"
                        >
                            <Pencil class="h-4 w-4" />
                        </button>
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

        <Modal
            :is-open="showModal"
            :on-close="closeModal"
            title="Editar parada"
            :subtitle="`#${editingStop?.code || ''} · ${editingStop?.company || ''}`"
            max-width="max-w-xl"
        >
            <div class="space-y-4">
                <div>
                    <label class="block text-sm font-bold text-admin-foreground mb-1">Nombre original (sincronizado)</label>
                    <div class="w-full px-4 py-3 rounded-xl border border-admin-border bg-admin-muted/50 text-admin-muted-foreground text-sm">{{ editingStop?.name }}</div>
                </div>
                <div>
                    <label class="block text-sm font-bold text-admin-foreground mb-1">Nombre personalizado</label>
                    <input
                        v-model="editCustomName"
                        type="text"
                        placeholder="Dejar vacío para usar el nombre original"
                        class="w-full px-4 py-3 rounded-xl border border-admin-border bg-admin-card text-admin-foreground text-sm focus:outline-none focus:ring-2 focus:ring-admin-primary/30 focus:border-admin-primary transition-shadow"
                    />
                </div>

                <div>
                    <label class="block text-sm font-bold text-admin-foreground mb-2">Coordenadas (arrastra el pin para mover la parada)</label>
                    <div class="h-64 rounded-xl overflow-hidden border border-admin-border relative">
                        <MapView
                            ref="coordMapRef"
                            theme="light"
                            class="absolute inset-0"
                            :center="editLon != null && editLat != null ? [editLon, editLat] : DEFAULT_CENTER"
                            :zoom="16"
                        >
                            <MapMarker
                                draggable
                                :longitude="editLon ?? DEFAULT_CENTER[0]"
                                :latitude="editLat ?? DEFAULT_CENTER[1]"
                                @drag="onMarkerDrag"
                            >
                                <MarkerContent>
                                    <div class="cursor-move">
                                        <MapPin class="fill-admin-primary stroke-white" :size="30" />
                                    </div>
                                </MarkerContent>
                            </MapMarker>
                        </MapView>
                    </div>
                    <div class="mt-2 grid grid-cols-2 gap-3">
                        <div>
                            <label class="block text-xs font-bold text-admin-foreground mb-1">Latitud</label>
                            <input
                                v-model.number="editLat"
                                type="number"
                                step="0.000001"
                                @change="recenterMap"
                                class="w-full px-3 py-2.5 rounded-xl border border-admin-border bg-admin-card text-admin-foreground text-sm focus:outline-none focus:ring-2 focus:ring-admin-primary/30 focus:border-admin-primary transition-shadow"
                            />
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-admin-foreground mb-1">Longitud</label>
                            <input
                                v-model.number="editLon"
                                type="number"
                                step="0.000001"
                                @change="recenterMap"
                                class="w-full px-3 py-2.5 rounded-xl border border-admin-border bg-admin-card text-admin-foreground text-sm focus:outline-none focus:ring-2 focus:ring-admin-primary/30 focus:border-admin-primary transition-shadow"
                            />
                        </div>
                    </div>
                    <p v-if="originalLat != null && originalLon != null" class="mt-1 text-[11px] text-admin-muted-foreground">
                        Original: {{ originalLat.toFixed(6) }}, {{ originalLon.toFixed(6) }}
                    </p>
                </div>
            </div>
            <template #footer>
                <button
                    @click="resetAll"
                    class="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold text-admin-muted-foreground hover:bg-admin-muted transition-colors cursor-pointer"
                >
                    Restablecer originales
                </button>
                <button
                    @click="closeModal"
                    class="px-4 py-2 rounded-xl text-sm font-bold text-admin-muted-foreground hover:bg-admin-muted transition-colors cursor-pointer"
                >
                    Cancelar
                </button>
                <button
                    @click="saveStop"
                    :disabled="saving"
                    class="px-4 py-2 rounded-xl text-sm font-bold text-admin-primary-foreground bg-admin-primary hover:opacity-90 disabled:opacity-60 transition-opacity cursor-pointer"
                >
                    {{ saving ? "Guardando..." : "Guardar" }}
                </button>
            </template>
        </Modal>
    </div>
</template>
