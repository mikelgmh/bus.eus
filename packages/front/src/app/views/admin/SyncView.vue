<script setup lang="ts">
import { ref, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
const API_URL = import.meta.env.PUBLIC_API_URL || (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");

const providers = ref<any[]>([]);
const loading = ref(true);
const results = ref<Record<string, string>>({});

async function getHeaders() {
    const { data: session } = await authClient.getSession();
    if (!session) return null;
    return { Authorization: `Bearer ${session.session.token}` };
}

async function syncCompany(company: string) {
    const headers = await getHeaders();
    if (!headers) return;
    results.value[company] = "sincronizando...";
    try {
        const res = await fetch(`${API_URL}/api/admin/sync/${company}`, { method: "POST", headers });
        const data = await res.json();
        results.value[company] = data?.success ? "ok" : "error";
    } catch { results.value[company] = "error"; }
}

async function syncAll() {
    const headers = await getHeaders();
    if (!headers) return;
    results.value["all"] = "sincronizando...";
    try {
        const res = await fetch(`${API_URL}/api/admin/sync`, { method: "POST", headers });
        const data = await res.json();
        if (data?.results) {
            for (const [k, v] of Object.entries(data.results)) results.value[k] = v as string;
        }
        results.value["all"] = "completado";
    } catch { results.value["all"] = "error"; }
}

onMounted(async () => {
    const headers = await getHeaders();
    if (!headers) { loading.value = false; return; }
    const res = await fetch(`${API_URL}/api/admin/providers`, { headers });
    if (res.ok) providers.value = await res.json();
    loading.value = false;
});
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-6">Sincronizar</h2>
        <div v-if="loading" class="text-gray-500">Cargando...</div>
        <div v-else class="flex flex-col gap-4">
            <div v-for="p in providers" :key="p.id" class="bg-white rounded-xl p-5 border border-gray-100 shadow-sm flex items-center justify-between">
                <div>
                    <p class="font-bold text-gray-900">{{ p.name }}</p>
                    <p class="text-sm text-gray-500">{{ p.id }}</p>
                    <p v-if="results[p.id]" class="text-xs mt-1" :class="results[p.id] === 'ok' ? 'text-green-600' : results[p.id] === 'error' ? 'text-red-600' : 'text-gray-400'">{{ results[p.id] }}</p>
                </div>
                <button @click="syncCompany(p.id)" :disabled="results[p.id] === 'sincronizando...'" class="px-4 py-2 bg-primary text-white text-sm font-bold rounded-lg active:scale-95 transition-transform disabled:opacity-50">Sincronizar</button>
            </div>
            <div class="mt-4 pt-4 border-t border-gray-200">
                <button @click="syncAll" class="px-6 py-3 bg-gray-900 text-white font-bold rounded-xl active:scale-95 transition-transform">Sincronizar todas</button>
                <p v-if="results['all']" class="text-sm mt-2 text-gray-500">{{ results.all }}</p>
            </div>
        </div>
    </div>
</template>
