<script setup lang="ts">
import { ref, watch, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";
import { Plus, Search, Pencil, MoreHorizontal } from "lucide-vue-next";
import Modal from "../../../components/ui/modals/Modal.vue";

interface Line {
    code: string;
    customCode: string | null;
    description: string;
    customDescription: string | null;
    company: string | null;
    operator: string | null;
}

const lines = ref<Line[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);
const search = ref("");
const page = ref(1);
const limit = 20;
const totalPages = ref(1);
const total = ref(0);

const editingLine = ref<Line | null>(null);
const showModal = ref(false);
const editCustomCode = ref("");
const editCustomName = ref("");
const saving = ref(false);

async function getToken() {
    const { data: session } = await authClient.getSession();
    return session?.session?.token as string | undefined;
}

async function loadLines() {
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
        const res = await fetch(`${API_URL}/api/admin/lines?${params}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(`Error ${res.status}`);
        const json = await res.json();
        lines.value = json.data ?? [];
        totalPages.value = json.totalPages ?? 1;
        total.value = json.total ?? 0;
    } catch (e) {
        error.value = "No se pudieron cargar las líneas";
        lines.value = [];
    } finally {
        loading.value = false;
    }
}

let searchTimeout: ReturnType<typeof setTimeout> | null = null;
watch(search, () => {
    page.value = 1;
    if (searchTimeout) clearTimeout(searchTimeout);
    searchTimeout = setTimeout(loadLines, 300);
});

watch(page, loadLines);

onMounted(loadLines);

function openEdit(line: Line) {
    editingLine.value = line;
    editCustomCode.value = line.customCode || "";
    editCustomName.value = line.customDescription || "";
    showModal.value = true;
}

function closeModal() {
    showModal.value = false;
    editingLine.value = null;
}

function resetAll() {
    editCustomCode.value = "";
    editCustomName.value = "";
}

async function saveCustomName() {
    if (!editingLine.value) return;
    saving.value = true;
    try {
        const token = await getToken();
        if (!token) return;
        await fetch(`${API_URL}/api/admin/lines/${editingLine.value.code}`, {
            method: "PUT",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                customCode: editCustomCode.value || null,
                customDescription: editCustomName.value || null,
            }),
        });
        await loadLines();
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
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-admin-primary">Catálogo</p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight text-admin-foreground">Líneas</h1>
                <p class="text-sm text-admin-muted-foreground">Gestiona todas las líneas registradas en el sistema.</p>
            </div>
            <button
                @click="() => alert('Próximamente')"
                class="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-admin-primary text-admin-primary-foreground text-sm font-semibold shadow-sm hover:opacity-90 transition-opacity cursor-pointer"
            >
                <Plus class="h-4 w-4" /> Nueva línea
            </button>
        </header>

        <div class="bg-admin-card border border-admin-border/70 rounded-2xl shadow-sm">
            <div class="p-4 border-b border-admin-border/70">
                <div class="relative max-w-md">
                    <Search class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-admin-muted-foreground" />
                    <input
                        v-model="search"
                        placeholder="Buscar por código, nombre o compañía"
                        class="w-full h-10 pl-10 pr-3 rounded-xl bg-admin-muted/60 text-sm text-admin-foreground placeholder:text-admin-muted-foreground outline-none focus:ring-2 focus:ring-admin-primary/30 border border-transparent"
                    />
                </div>
            </div>

            <div v-if="loading" class="p-8 text-center text-admin-muted-foreground text-sm">Cargando líneas...</div>
            <div v-else-if="error" class="p-8 text-center text-admin-destructive text-sm">{{ error }}</div>
            <div v-else-if="!lines.length" class="p-8 text-center text-admin-muted-foreground text-sm">No se encontraron líneas.</div>

            <div v-else class="overflow-x-auto">
                <table class="w-full text-sm">
                    <thead>
                        <tr class="text-left text-xs uppercase tracking-wider text-admin-muted-foreground bg-admin-muted/40">
                            <th class="px-5 py-3 font-semibold">Código</th>
                            <th class="px-5 py-3 font-semibold">Nombre</th>
                            <th class="px-5 py-3 font-semibold">Compañía</th>
                            <th class="px-5 py-3 font-semibold">Operador</th>
                            <th class="px-5 py-3 font-semibold">Estado</th>
                            <th class="px-5 py-3" />
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="line in lines"
                            :key="line.code"
                            class="border-t border-admin-border/60 hover:bg-admin-primary-soft/40 transition-colors"
                        >
                            <td class="px-5 py-3.5">
                                <span class="inline-flex items-center px-2.5 py-1 rounded-lg bg-admin-primary text-admin-primary-foreground font-bold text-xs">
                                    {{ line.customCode || line.code }}
                                </span>
                            </td>
                            <td class="px-5 py-3.5 font-medium text-admin-foreground">{{ line.customDescription || line.description }}</td>
                            <td class="px-5 py-3.5 text-admin-muted-foreground">{{ line.company || "—" }}</td>
                            <td class="px-5 py-3.5 text-admin-muted-foreground">{{ line.operator || "—" }}</td>
                            <td class="px-5 py-3.5">
                                <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700">
                                    Activa
                                </span>
                            </td>
                            <td class="px-5 py-3.5 text-right">
                                <div class="inline-flex items-center gap-1">
                                    <button
                                        @click="openEdit(line)"
                                        class="h-8 w-8 grid place-items-center rounded-lg hover:bg-admin-muted text-admin-muted-foreground transition-colors cursor-pointer"
                                    >
                                        <Pencil class="h-4 w-4" />
                                    </button>
                                    <button
                                        class="h-8 w-8 grid place-items-center rounded-lg hover:bg-admin-muted text-admin-muted-foreground transition-colors cursor-pointer"
                                    >
                                        <MoreHorizontal class="h-4 w-4" />
                                    </button>
                                </div>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <div v-if="lines.length" class="flex items-center justify-between px-5 py-4 border-t border-admin-border/70 text-sm">
                <p class="text-admin-muted-foreground">
                    Mostrando <span class="font-medium text-admin-foreground">{{ lines.length }}</span> de <span class="font-medium text-admin-foreground">{{ total }}</span> líneas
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
            title="Editar línea"
            :subtitle="`${editingLine?.code || ''} · ${editingLine?.company || ''}`"
            max-width="max-w-lg"
        >
            <div class="space-y-4">
                <div>
                    <label class="block text-sm font-bold text-admin-foreground mb-1">Código original</label>
                    <div class="w-full px-4 py-3 rounded-xl border border-admin-border bg-admin-muted/50 text-admin-muted-foreground text-sm">{{ editingLine?.code }}</div>
                </div>
                <div>
                    <label class="block text-sm font-bold text-admin-foreground mb-1">Código personalizado</label>
                    <input
                        v-model="editCustomCode"
                        type="text"
                        placeholder="Dejar vacío para usar el original"
                        class="w-full px-4 py-3 rounded-xl border border-admin-border bg-admin-card text-admin-foreground text-sm focus:outline-none focus:ring-2 focus:ring-admin-primary/30 focus:border-admin-primary transition-shadow"
                    />
                </div>
                <div>
                    <label class="block text-sm font-bold text-admin-foreground mb-1">Nombre original (sincronizado)</label>
                    <div class="w-full px-4 py-3 rounded-xl border border-admin-border bg-admin-muted/50 text-admin-muted-foreground text-sm">{{ editingLine?.description }}</div>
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
                    @click="saveCustomName"
                    :disabled="saving"
                    class="px-4 py-2 rounded-xl text-sm font-bold text-admin-primary-foreground bg-admin-primary hover:opacity-90 disabled:opacity-60 transition-opacity cursor-pointer"
                >
                    {{ saving ? "Guardando..." : "Guardar" }}
                </button>
            </template>
        </Modal>
    </div>
</template>
