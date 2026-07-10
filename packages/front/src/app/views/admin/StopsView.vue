<script setup lang="ts">
import { ref, onMounted, watch } from "vue";
const API_URL = import.meta.env.PUBLIC_API_URL || (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");
import { authClient } from "../../../lib/auth-client";

const stops = ref<any[]>([]);
const loading = ref(true);
const search = ref("");

async function loadStops() {
    const { data: session } = await authClient.getSession();
    if (!session) { loading.value = false; return; }
    const url = search.value ? `${API_URL}/api/admin/stops?search=${encodeURIComponent(search.value)}&limit=200` : `${API_URL}/api/admin/stops?limit=200`;
    const res = await fetch(url, {
        headers: { Authorization: `Bearer ${session.session.token}` },
    });
    if (res.ok) stops.value = await res.json();
    loading.value = false;
}

onMounted(loadStops);

let timer: any;
watch(search, () => { clearTimeout(timer); timer = setTimeout(loadStops, 300); });
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-4">Paradas</h2>
        <input v-model="search" class="w-full max-w-md px-4 py-2.5 border border-gray-200 rounded-xl text-sm mb-4 focus:ring-2 focus:ring-primary focus:outline-none" placeholder="Buscar por nombre o código..." />
        <div v-if="loading" class="text-gray-500">Cargando...</div>
        <div v-else-if="!stops.length" class="text-gray-500">No hay paradas</div>
        <div v-else class="bg-white rounded-xl border border-gray-100 shadow-sm overflow-auto max-h-[70vh]">
            <table class="w-full text-sm">
                <thead class="sticky top-0 bg-gray-50"><tr class="text-left">
                    <th class="px-4 py-3 font-semibold text-gray-600">Código</th>
                    <th class="px-4 py-3 font-semibold text-gray-600">Nombre</th>
                    <th class="px-4 py-3 font-semibold text-gray-600">Compañía</th>
                    <th class="px-4 py-3 font-semibold text-gray-600">Coordenadas</th>
                </tr></thead>
                <tbody>
                    <tr v-for="s in stops" :key="s.code" class="border-t border-gray-50 hover:bg-gray-50">
                        <td class="px-4 py-3 font-mono font-bold">{{ s.code }}</td>
                        <td class="px-4 py-3">{{ s.name }}</td>
                        <td class="px-4 py-3"><span class="px-2 py-0.5 rounded text-xs font-bold bg-primary/10 text-primary">{{ s.company }}</span></td>
                        <td class="px-4 py-3 text-gray-500">{{ s.latitude && s.longitude ? `${Number(s.latitude).toFixed(4)}, ${Number(s.longitude).toFixed(4)}` : "-" }}</td>
                    </tr>
                </tbody>
            </table>
        </div>
    </div>
</template>
