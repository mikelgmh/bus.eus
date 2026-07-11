<script setup lang="ts">
import { ref } from "vue";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";
import Modal from "../../../components/ui/modals/Modal.vue";
import { Pencil, RotateCcw } from "lucide-vue-next";

const columns = [
    { key: "code", label: "Código", type: "Text", searchable: true },
    { key: "description", label: "Descripción", type: "Text", searchable: true },
    { key: "company", label: "Compañía", type: "Text" },
    { key: "operator", label: "Operador", type: "Text" },
    { key: "actions", label: "", type: "Actions" },
];

const editingLine = ref<{ code: string; customCode: string | null; description: string; customDescription: string | null } | null>(null);
const showModal = ref(false);
const editCustomCode = ref("");
const editCustomName = ref("");

async function openEdit(line: any) {
    editingLine.value = { code: line.code, customCode: line.customCode || null, description: line.description, customDescription: line.customDescription || null };
    editCustomCode.value = line.customCode || "";
    editCustomName.value = line.customDescription || "";
    showModal.value = true;
}

async function saveCustomName() {
    if (!editingLine.value) return;
    const { data: session } = await authClient.getSession();
    if (!session) return;
    await fetch(`${API_URL}/api/admin/lines/${editingLine.value.code}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${session.session.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ customCode: editCustomCode.value || null, customDescription: editCustomName.value || null }),
    });
    showModal.value = false;
    editingLine.value = null;
}

function resetAll() {
    editCustomCode.value = "";
    editCustomName.value = "";
}

function closeModal() {
    showModal.value = false;
    editingLine.value = null;
}
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-4">Líneas</h2>
        <GenericTable
            :columns="columns"
            endpoint="/api/admin/lines"
            data-result-key="data"
            item-key="code"
            :page-size="20"
            search-placeholder="Buscar por código o descripción..."
        >
            <template #row-actions="{ item }">
                <button @click="openEdit(item)" title="Editar línea" class="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-700 transition-colors cursor-pointer">
                    <Pencil :size="16" />
                </button>
            </template>
            <template #cell-code="{ item }">
                <span class="font-bold">{{ item.customCode || item.code }}</span>
            </template>
            <template #cell-description="{ item }">
                <span>{{ item.customDescription || item.description }}</span>
            </template>
        </GenericTable>

        <Modal
            :is-open="showModal"
            :on-close="closeModal"
            title="Editar línea"
            :subtitle="`${editingLine?.code || ''} · ${editingLine?.company || ''}`"
            max-width="max-w-lg"
        >
            <div class="space-y-4">
                <div>
                    <label class="block text-sm font-bold text-slate-700 mb-1">Código original</label>
                    <div class="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 text-slate-500 text-sm">{{ editingLine?.code }}</div>
                </div>
                <div>
                    <label class="block text-sm font-bold text-slate-700 mb-1">Código personalizado</label>
                    <input v-model="editCustomCode" type="text" placeholder="Dejar vacío para usar el original"
                        class="w-full px-4 py-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-shadow" />
                </div>
                <div>
                    <label class="block text-sm font-bold text-slate-700 mb-1">Nombre original (sincronizado)</label>
                    <div class="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 text-slate-500 text-sm">{{ editingLine?.description }}</div>
                </div>
                <div>
                    <label class="block text-sm font-bold text-slate-700 mb-1">Nombre personalizado</label>
                    <input v-model="editCustomName" type="text" placeholder="Dejar vacío para usar el nombre original"
                        class="w-full px-4 py-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-shadow" />
                </div>
            </div>
            <template #footer>
                <button @click="resetAll" class="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer">
                    <RotateCcw :size="16" /> Restablecer originales
                </button>
                <button @click="closeModal" class="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer">Cancelar</button>
                <button @click="saveCustomName" class="px-4 py-2 rounded-xl text-sm font-bold text-white bg-primary hover:bg-primary/90 transition-colors cursor-pointer">Guardar</button>
            </template>
        </Modal>
    </div>
</template>
