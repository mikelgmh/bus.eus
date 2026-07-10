<script setup lang="ts">
import { ref, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
const API_URL = import.meta.env.PUBLIC_API_URL || (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");

const providers = ref<any[]>([]);
const loading = ref(true);

onMounted(async () => {
    const { data: session } = await authClient.getSession();
    if (!session) { loading.value = false; return; }
    const res = await fetch(`${API_URL}/api/admin/providers`, {
        headers: { Authorization: `Bearer ${session.session.token}` },
    });
    if (res.ok) providers.value = await res.json();
    loading.value = false;
});
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-6">Proveedores</h2>
        <div v-if="loading" class="text-gray-500">Cargando...</div>
        <div v-else class="flex flex-col gap-3">
            <div v-for="p in providers" :key="p.id" class="bg-white rounded-xl p-5 border border-gray-100 shadow-sm flex items-center justify-between">
                <div>
                    <p class="font-bold text-gray-900">{{ p.name }}</p>
                    <p class="text-sm text-gray-500">ID: {{ p.id }}</p>
                </div>
                <span class="px-3 py-1 bg-green-100 text-green-700 text-xs font-bold rounded-full">Activo</span>
            </div>
            <div v-if="!providers.length" class="text-gray-500">No hay proveedores</div>
        </div>
    </div>
</template>
