<script setup lang="ts">
import { ref, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";

const API_URL = import.meta.env.PUBLIC_API_URL || "http://localhost:3000";

const stats = ref<any>(null);
const loading = ref(true);

async function fetchWithAuth(path: string) {
    const { data: session } = await authClient.getSession();
    if (!session) return null;
    const res = await fetch(`${API_URL}${path}`, {
        headers: { Authorization: `Bearer ${session.session.token}` },
    });
    if (!res.ok) return null;
    return res.json();
}

onMounted(async () => {
    stats.value = await fetchWithAuth("/api/admin/stats");
    loading.value = false;
});
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-6">Dashboard</h2>

        <div v-if="loading" class="text-gray-500">Cargando...</div>

        <div v-else-if="!stats" class="text-red-600">Error al cargar estadísticas</div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div class="bg-white rounded-xl p-5 border border-gray-100 shadow-sm">
                <p class="text-xs font-semibold text-gray-400 uppercase tracking-wider">Líneas</p>
                <p class="text-3xl font-black text-gray-900 mt-1">{{ stats.lines }}</p>
            </div>
            <div class="bg-white rounded-xl p-5 border border-gray-100 shadow-sm">
                <p class="text-xs font-semibold text-gray-400 uppercase tracking-wider">Paradas</p>
                <p class="text-3xl font-black text-gray-900 mt-1">{{ stats.stops }}</p>
            </div>
            <div class="bg-white rounded-xl p-5 border border-gray-100 shadow-sm">
                <p class="text-xs font-semibold text-gray-400 uppercase tracking-wider">Compañías</p>
                <p class="text-3xl font-black text-gray-900 mt-1">{{ stats.companies?.length || 0 }}</p>
            </div>
            <div class="bg-white rounded-xl p-5 border border-gray-100 shadow-sm">
                <p class="text-xs font-semibold text-gray-400 uppercase tracking-wider">Vehículos en ruta</p>
                <p class="text-3xl font-black text-gray-900 mt-1">{{ stats.vehiclePositions }}</p>
            </div>
        </div>

        <div v-if="stats" class="mt-6">
            <h3 class="text-lg font-bold text-gray-900 mb-3">Compañías</h3>
            <div class="flex gap-2 flex-wrap">
                <span v-for="c in stats.companies" :key="c" class="px-3 py-1 bg-primary/10 text-primary text-sm font-bold rounded-lg">{{ c }}</span>
            </div>

            <h3 class="text-lg font-bold text-gray-900 mt-6 mb-3">Estado del servidor</h3>
            <p class="text-sm text-gray-500">Uptime: {{ Math.round(stats.uptime / 60) }} minutos</p>
        </div>
    </div>
</template>
