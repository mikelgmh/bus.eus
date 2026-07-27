<script setup lang="ts">
import { ref, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";
import { Plus, AlertTriangle, AlertCircle, Info, Trash2, X, Pencil } from "lucide-vue-next";

interface Notice {
    id: number;
    title: string;
    message: string;
    type: "info" | "warning" | "error";
    active: boolean;
    startDate: string;
    endDate: string | null;
    createdAt: string;
    updatedAt: string;
}

type NoticeType = "info" | "warning" | "error";

const notices = ref<Notice[]>([]);
const loading = ref(true);
const showForm = ref(false);
const editing = ref<Notice | null>(null);
const saving = ref(false);

const form = ref({
    title: "",
    message: "",
    type: "info" as NoticeType,
    active: true,
    startDate: "",
    endDate: "",
});

async function getToken() {
    const { data: session } = await authClient.getSession();
    return session?.session?.token || "";
}

async function fetchNotices() {
    loading.value = true;
    const token = await getToken();
    const res = await fetch(`${API_URL}/api/admin/notices`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
        const json = await res.json();
        notices.value = json.data;
    }
    loading.value = false;
}

function openCreate() {
    editing.value = null;
    form.value = { title: "", message: "", type: "info", active: true, startDate: "", endDate: "" };
    showForm.value = true;
}

function openEdit(notice: Notice) {
    editing.value = notice;
    form.value = {
        title: notice.title,
        message: notice.message,
        type: notice.type,
        active: notice.active,
        startDate: notice.startDate ? new Date(notice.startDate).toISOString().slice(0, 16) : "",
        endDate: notice.endDate ? new Date(notice.endDate).toISOString().slice(0, 16) : "",
    };
    showForm.value = true;
}

async function save() {
    saving.value = true;
    const token = await getToken();
    const body = {
        title: form.value.title,
        message: form.value.message,
        type: form.value.type,
        active: form.value.active,
        startDate: form.value.startDate || new Date().toISOString().slice(0, 16),
        endDate: form.value.endDate || null,
    };

    const url = editing.value
        ? `${API_URL}/api/admin/notices/${editing.value.id}`
        : `${API_URL}/api/admin/notices`;
    const method = editing.value ? "PUT" : "POST";

    const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
    });

    saving.value = false;
    if (res.ok) {
        showForm.value = false;
        await fetchNotices();
    }
}

async function remove(notice: Notice) {
    if (!confirm(`¿Eliminar aviso "${notice.title}"?`)) return;
    const token = await getToken();
    await fetch(`${API_URL}/api/admin/notices/${notice.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
    });
    await fetchNotices();
}

function typeMeta(type: NoticeType) {
    if (type === "warning")
        return { Icon: AlertTriangle, bg: "bg-amber-50", text: "text-amber-700", label: "Warning" };
    if (type === "error")
        return { Icon: AlertCircle, bg: "bg-rose-50", text: "text-rose-700", label: "Error" };
    return { Icon: Info, bg: "bg-sky-50", text: "text-sky-700", label: "Info" };
}

function formatDate(iso: string) {
    try {
        const d = new Date(iso);
        return d.toLocaleDateString("es-ES", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    } catch {
        return iso;
    }
}

onMounted(fetchNotices);
</script>

<template>
    <div class="p-6 lg:p-8 space-y-6">
        <header class="flex flex-wrap items-end justify-between gap-4">
            <div>
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-admin-primary">Comunicación</p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight text-admin-foreground">Alertas</h1>
                <p class="text-sm text-admin-muted-foreground">Crea y gestiona avisos visibles en la app.</p>
            </div>
            <button
                @click="openCreate"
                class="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-admin-primary text-admin-primary-foreground text-sm font-semibold shadow-sm hover:bg-admin-primary-glow transition-colors"
            >
                <Plus class="h-4 w-4" /> Crear alerta
            </button>
        </header>

        <div v-if="loading" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div v-for="i in 4" :key="i" class="bg-admin-card border border-admin-border/70 rounded-2xl p-5 shadow-sm animate-pulse">
                <div class="flex items-start gap-3">
                    <div class="h-10 w-10 rounded-xl bg-admin-muted"></div>
                    <div class="flex-1 space-y-2">
                        <div class="h-4 w-32 bg-admin-muted rounded"></div>
                        <div class="h-3 w-full bg-admin-muted rounded"></div>
                        <div class="h-3 w-2/3 bg-admin-muted rounded"></div>
                    </div>
                </div>
            </div>
        </div>

        <div v-else-if="notices.length === 0" class="text-center py-16 text-admin-muted-foreground">
            <Info class="h-8 w-8 mx-auto mb-3 opacity-50" />
            <p class="text-sm font-medium">No hay alertas activas.</p>
        </div>

        <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div
                v-for="notice in notices"
                :key="notice.id"
                class="bg-admin-card border border-admin-border/70 rounded-2xl p-5 shadow-sm"
            >
                <div class="flex items-start gap-3">
                    <div
                        class="h-10 w-10 rounded-xl grid place-items-center shrink-0"
                        :class="[typeMeta(notice.type).bg, typeMeta(notice.type).text]"
                    >
                        <component :is="typeMeta(notice.type).Icon" class="h-5 w-5" />
                    </div>
                    <div class="flex-1 min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                            <span
                                class="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
                                :class="[typeMeta(notice.type).bg, typeMeta(notice.type).text]"
                            >
                                {{ typeMeta(notice.type).label }}
                            </span>
                            <span
                                class="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
                                :class="notice.active ? 'bg-emerald-50 text-emerald-700' : 'bg-admin-muted text-admin-muted-foreground'"
                            >
                                {{ notice.active ? "Activo" : "Inactivo" }}
                            </span>
                        </div>
                        <p class="font-semibold truncate text-admin-foreground mt-1.5">{{ notice.title }}</p>
                        <p class="mt-1 text-sm text-admin-muted-foreground">{{ notice.message }}</p>
                        <p class="mt-3 text-xs text-admin-muted-foreground">
                            {{ formatDate(notice.startDate) }} → {{ notice.endDate ? formatDate(notice.endDate) : "Sin fin" }}
                        </p>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                        <button
                            @click="openEdit(notice)"
                            class="h-8 w-8 grid place-items-center rounded-lg text-admin-muted-foreground hover:bg-admin-muted transition-colors"
                            aria-label="Editar"
                        >
                            <Pencil class="h-4 w-4" />
                        </button>
                        <button
                            @click="remove(notice)"
                            class="h-8 w-8 grid place-items-center rounded-lg text-admin-muted-foreground hover:bg-rose-50 hover:text-admin-destructive transition-colors"
                            aria-label="Eliminar"
                        >
                            <Trash2 class="h-4 w-4" />
                        </button>
                    </div>
                </div>
            </div>
        </div>

        <Teleport to="body">
            <div
                v-if="showForm"
                class="fixed inset-0 z-50 bg-admin-foreground/40 backdrop-blur-sm grid place-items-center p-4"
                @click="showForm = false"
            >
                <form
                    @submit.prevent="save"
                    @click.stop
                    class="bg-admin-card rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden border border-admin-border"
                >
                    <div class="flex items-center justify-between px-6 py-4 border-b border-admin-border">
                        <h2 class="font-bold tracking-tight text-admin-foreground">
                            {{ editing ? "Editar alerta" : "Nueva alerta" }}
                        </h2>
                        <button
                            type="button"
                            @click="showForm = false"
                            class="h-8 w-8 grid place-items-center rounded-lg hover:bg-admin-muted text-admin-muted-foreground transition-colors"
                        >
                            <X class="h-4 w-4" />
                        </button>
                    </div>

                    <div class="p-6 space-y-4">
                        <div>
                            <label class="text-xs font-semibold text-admin-muted-foreground uppercase tracking-wider">Tipo</label>
                            <div class="mt-2 grid grid-cols-3 gap-2">
                                <button
                                    v-for="t in (['info', 'warning', 'error'] as NoticeType[])"
                                    :key="t"
                                    type="button"
                                    @click="form.type = t"
                                    class="flex items-center justify-center gap-2 h-10 rounded-xl text-sm font-semibold border transition-colors"
                                    :class="
                                        form.type === t
                                            ? `${typeMeta(t).bg} ${typeMeta(t).text} border-transparent`
                                            : 'bg-admin-card border-admin-border text-admin-muted-foreground hover:bg-admin-muted'
                                    "
                                >
                                    <component :is="typeMeta(t).Icon" class="h-4 w-4" />
                                    {{ typeMeta(t).label }}
                                </button>
                            </div>
                        </div>

                        <label class="block">
                            <span class="text-xs font-semibold text-admin-muted-foreground uppercase tracking-wider">Título</span>
                            <input
                                v-model="form.title"
                                required
                                class="mt-1.5 w-full h-10 px-3 rounded-xl bg-admin-muted/60 text-sm text-admin-foreground outline-none focus:ring-2 focus:ring-admin-primary/30 border border-transparent"
                                placeholder="Título breve"
                            />
                        </label>

                        <label class="block">
                            <span class="text-xs font-semibold text-admin-muted-foreground uppercase tracking-wider">Mensaje</span>
                            <textarea
                                v-model="form.message"
                                required
                                rows="3"
                                class="mt-1.5 w-full px-3 py-2 rounded-xl bg-admin-muted/60 text-sm text-admin-foreground outline-none focus:ring-2 focus:ring-admin-primary/30 resize-none border border-transparent"
                                placeholder="Detalles de la alerta"
                            ></textarea>
                        </label>

                        <label class="flex items-center gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                v-model="form.active"
                                class="h-4 w-4 rounded border-admin-border text-admin-primary focus:ring-admin-primary/30"
                            />
                            <span class="text-sm text-admin-foreground">Activo</span>
                        </label>

                        <div class="grid grid-cols-2 gap-3">
                            <label class="block">
                                <span class="text-xs font-semibold text-admin-muted-foreground uppercase tracking-wider">Inicio</span>
                                <input
                                    type="datetime-local"
                                    v-model="form.startDate"
                                    required
                                    class="mt-1.5 w-full h-10 px-3 rounded-xl bg-admin-muted/60 text-sm text-admin-foreground outline-none focus:ring-2 focus:ring-admin-primary/30 border border-transparent"
                                />
                            </label>
                            <label class="block">
                                <span class="text-xs font-semibold text-admin-muted-foreground uppercase tracking-wider">Fin</span>
                                <input
                                    type="datetime-local"
                                    v-model="form.endDate"
                                    class="mt-1.5 w-full h-10 px-3 rounded-xl bg-admin-muted/60 text-sm text-admin-foreground outline-none focus:ring-2 focus:ring-admin-primary/30 border border-transparent"
                                />
                            </label>
                        </div>
                    </div>

                    <div class="px-6 py-4 bg-admin-muted/40 flex items-center justify-end gap-2">
                        <button
                            type="button"
                            @click="showForm = false"
                            class="h-10 px-4 rounded-xl text-sm font-semibold text-admin-muted-foreground hover:bg-admin-muted transition-colors"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            :disabled="saving || !form.title || !form.message || !form.startDate"
                            class="h-10 px-4 rounded-xl bg-admin-primary text-admin-primary-foreground text-sm font-semibold shadow-sm hover:bg-admin-primary-glow transition-colors disabled:opacity-50"
                        >
                            {{ saving ? "Guardando..." : (editing ? "Guardar cambios" : "Crear alerta") }}
                        </button>
                    </div>
                </form>
            </div>
        </Teleport>
    </div>
</template>
