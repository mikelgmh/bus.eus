<script setup lang="ts">
import { ref, onMounted, watch } from "vue";
const API_URL = import.meta.env.PUBLIC_API_URL || (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");
import { authClient } from "../../../lib/auth-client";

const lines = ref<any[]>([]);
const loading = ref(true);
const companyFilter = ref("");

async function fetchLines() {
    const { data: session } = await authClient.getSession();
    if (!session) { loading.value = false; return; }
    const url = companyFilter.value ? `${API_URL}/api/admin/lines?company=${companyFilter.value}` : `${API_URL}/api/admin/lines`;
    const res = await fetch(url, {
        headers: { Authorization: `Bearer ${session.session.token}` },
    });
    if (res.ok) lines.value = await res.json();
    loading.value = false;
}

onMounted(fetchLines);
watch(companyFilter, () => { loading.value = true; fetchLines(); });
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-4">Líneas</h2>
        <div class="flex gap-2 mb-4">
            <button @click="companyFilter = ''" :class="['px-3 py-1.5 rounded-lg text-sm font-bold transition-colors', !companyFilter ? 'bg-primary text-white' : 'bg-gray-100 text-gray-700']">Todas</button>
            <button v-for="c in ['bizkaibus', 'bilbobus', 'kbus']" :key="c" @click="companyFilter = c" :class="['px-3 py-1.5 rounded-lg text-sm font-bold transition-colors', companyFilter === c ? 'bg-primary text-white' : 'bg-gray-100 text-gray-700']">{{ c }}</button>
        </div>
        <div v-if="loading" class="text-gray-500">Cargando...</div>
        <div v-else-if="!lines.length" class="text-gray-500">No hay líneas</div>
        <div v-else class="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <table class="w-full text-sm">
                <thead><tr class="bg-gray-50 text-left">
                    <th class="px-4 py-3 font-semibold text-gray-600">Código</th>
                    <th class="px-4 py-3 font-semibold text-gray-600">Descripción</th>
                    <th class="px-4 py-3 font-semibold text-gray-600">Compañía</th>
                    <th class="px-4 py-3 font-semibold text-gray-600">Operador</th>
                </tr></thead>
                <tbody>
                    <tr v-for="l in lines" :key="l.code" class="border-t border-gray-50 hover:bg-gray-50">
                        <td class="px-4 py-3 font-mono font-bold">{{ l.code }}</td>
                        <td class="px-4 py-3">{{ l.description }}</td>
                        <td class="px-4 py-3"><span class="px-2 py-0.5 rounded text-xs font-bold bg-primary/10 text-primary">{{ l.company }}</span></td>
                        <td class="px-4 py-3 text-gray-500">{{ l.operator || "-" }}</td>
                    </tr>
                </tbody>
            </table>
        </div>
    </div>
</template>
