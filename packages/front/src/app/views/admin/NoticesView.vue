<script setup lang="ts">
import { ref, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";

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

const notices = ref<Notice[]>([]);
const loading = ref(true);
const showForm = ref(false);
const editing = ref<Notice | null>(null);
const saving = ref(false);

const form = ref({
    title: "",
    message: "",
    type: "info" as "info" | "warning" | "error",
    active: true,
    startDate: "",
    endDate: "",
});

async function getToken() {
    const { data: session } = await authClient.getSession();
    return session?.session?.token || "";
}

async function fetchNotices() {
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

function typeBadge(type: string) {
    const map: Record<string, string> = {
        info: "bg-blue-100 text-blue-700",
        warning: "bg-amber-100 text-amber-700",
        error: "bg-red-100 text-red-700",
    };
    return map[type] || "bg-gray-100 text-gray-700";
}

onMounted(fetchNotices);
</script>

<template>
    <div>
        <div class="flex items-center justify-between mb-6">
            <div>
                <h1 class="text-xl font-black text-gray-900">Avisos</h1>
                <p class="text-sm text-gray-500 mt-0.5">Gestiona los avisos manuales que se muestran en la app</p>
            </div>
            <button @click="openCreate" class="px-4 py-2 bg-primary text-white text-sm font-bold rounded-xl hover:opacity-90 transition-opacity">
                Nuevo aviso
            </button>
        </div>

        <div v-if="loading" class="space-y-3">
            <div v-for="i in 3" :key="i" class="bg-white rounded-xl p-5 animate-pulse">
                <div class="h-5 w-48 bg-gray-200 rounded mb-3"></div>
                <div class="h-4 w-full bg-gray-100 rounded mb-2"></div>
                <div class="h-4 w-3/4 bg-gray-100 rounded"></div>
            </div>
        </div>

        <div v-else-if="notices.length === 0" class="text-center py-16 text-gray-400">
            <span class="material-symbols-outlined text-4xl mb-3">campaign</span>
            <p class="text-sm font-medium">No hay avisos todavía</p>
        </div>

        <div v-else class="space-y-3">
            <div v-for="notice in notices" :key="notice.id" class="bg-white rounded-xl border border-gray-100 p-5">
                <div class="flex items-start justify-between gap-4">
                    <div class="flex-1 min-w-0">
                        <div class="flex items-center gap-2 mb-1">
                            <span class="text-xs font-bold px-2 py-0.5 rounded-full" :class="typeBadge(notice.type)">
                                {{ notice.type }}
                            </span>
                            <span v-if="notice.active" class="text-xs font-bold text-green-600">Activo</span>
                            <span v-else class="text-xs font-bold text-gray-400">Inactivo</span>
                        </div>
                        <h3 class="text-base font-bold text-gray-900">{{ notice.title }}</h3>
                        <p class="text-sm text-gray-600 mt-1 whitespace-pre-line">{{ notice.message }}</p>
                        <div class="flex items-center gap-4 mt-2 text-xs text-gray-400">
                            <span>Inicio: {{ new Date(notice.startDate).toLocaleString("es") }}</span>
                            <span v-if="notice.endDate">Fin: {{ new Date(notice.endDate).toLocaleString("es") }}</span>
                        </div>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                        <button @click="openEdit(notice)" class="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 transition-colors">
                            <span class="material-symbols-outlined text-lg">edit</span>
                        </button>
                        <button @click="remove(notice)" class="w-8 h-8 flex items-center justify-center rounded-lg text-red-400 hover:bg-red-50 transition-colors">
                            <span class="material-symbols-outlined text-lg">delete</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>

        <!-- Modal -->
        <Teleport to="body">
            <div v-if="showForm" class="fixed inset-0 z-50 flex items-center justify-center bg-black/40" @click="showForm = false">
                <div class="mx-4 w-full max-w-lg bg-white rounded-2xl p-6 shadow-xl" @click.stop>
                    <h2 class="text-lg font-extrabold text-gray-900 mb-4">{{ editing ? "Editar aviso" : "Nuevo aviso" }}</h2>

                    <div class="space-y-4">
                        <div>
                            <label class="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Título</label>
                            <input v-model="form.title" class="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary" />
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Mensaje</label>
                            <textarea v-model="form.message" rows="3" class="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"></textarea>
                        </div>
                        <div class="grid grid-cols-2 gap-4">
                            <div>
                                <label class="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Tipo</label>
                                <select v-model="form.type" class="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary">
                                    <option value="info">Info</option>
                                    <option value="warning">Warning</option>
                                    <option value="error">Error</option>
                                </select>
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Activo</label>
                                <label class="flex items-center gap-2 mt-2 cursor-pointer">
                                    <input type="checkbox" v-model="form.active" class="rounded border-gray-300 text-primary focus:ring-primary/30" />
                                    <span class="text-sm text-gray-700">{{ form.active ? "Sí" : "No" }}</span>
                                </label>
                            </div>
                        </div>
                        <div class="grid grid-cols-2 gap-4">
                            <div>
                                <label class="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Inicio</label>
                                <input type="datetime-local" v-model="form.startDate" class="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary" />
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Fin (opcional)</label>
                                <input type="datetime-local" v-model="form.endDate" class="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary" />
                            </div>
                        </div>
                    </div>

                    <div class="flex items-center gap-3 mt-6">
                        <button @click="showForm = false" class="flex-1 rounded-xl border border-gray-200 py-3 text-sm font-bold text-gray-600 hover:bg-gray-50 transition-colors">
                            Cancelar
                        </button>
                        <button @click="save" :disabled="saving || !form.title" class="flex-1 rounded-xl bg-primary py-3 text-sm font-bold text-white hover:opacity-90 transition-opacity disabled:opacity-50">
                            {{ saving ? "Guardando..." : "Guardar" }}
                        </button>
                    </div>
                </div>
            </div>
        </Teleport>
    </div>
</template>
