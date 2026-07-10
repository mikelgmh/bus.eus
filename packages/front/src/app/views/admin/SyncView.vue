<script setup lang="ts">
import { ref, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";

const API_URL = import.meta.env.PUBLIC_API_URL || "http://localhost:3000";

const providers = ref<any[]>([]);
const loading = ref(true);
const results = ref<Record<string, string>>({});

async function fetchWithAuth(path: string, options?: RequestInit) {
    const { data: session } = await authClient.getSession();
    if (!session) return null;
    const res = await fetch(`${API_URL}${path}`, {
        ...options,
        headers: { ...options?.headers, Authorization: `Bearer ${session.session.token}` },
    });
    return res.json();
}

async function syncCompany(company: string) {
    results.value[company] = "sincronizando...";
    const res = await fetchWithAuth(`/api/admin/sync/${company}`, { method: "POST" });
    results.value[company] = res?.success ? "ok" : "error";
}

async function syncAll() {
    results.value["all"] = "sincronizando...";
    const res = await fetchWithAuth("/api/admin/sync", { method: "POST" });
    if (res?.results) {
        for (const [k, v] of Object.entries(res.results)) {
            results.value[k] = v as string;
        }
    }
    results.value["all"] = "completado";
}

onMounted(async () => {
    providers.value = await fetchWithAuth("/api/admin/providers") || [];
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
                <button @click="syncCompany(p.id)" class="px-4 py-2 bg-primary text-white text-sm font-bold rounded-lg active:scale-95 transition-transform">Sincronizar</button>
            </div>

            <div class="mt-4 pt-4 border-t border-gray-200">
                <button @click="syncAll" class="px-6 py-3 bg-gray-900 text-white font-bold rounded-xl active:scale-95 transition-transform">Sincronizar todas</button>
                <p v-if="results['all']" class="text-sm mt-2 text-gray-500">{{ results.all }}</p>
            </div>
        </div>
    </div>
</template>
