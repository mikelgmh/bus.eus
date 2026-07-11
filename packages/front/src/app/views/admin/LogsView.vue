<script setup lang="ts">
import { ref, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";

interface LogEntry {
    level: string;
    message: string;
    timestamp: string;
    data?: unknown;
}

const logs = ref<LogEntry[]>([]);
const loading = ref(true);

onMounted(async () => {
    const { data: session } = await authClient.getSession();
    if (!session) { loading.value = false; return; }
    const res = await fetch(`${API_URL}/api/admin/logs`, {
        headers: { Authorization: `Bearer ${session.session.token}` },
    });
    if (res.ok) logs.value = await res.json();
    loading.value = false;
});
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-6">Logs</h2>
        <div v-if="loading" class="text-gray-500">Cargando...</div>
        <div v-else-if="!logs.length" class="text-gray-400 text-sm">No hay logs</div>
        <div v-else class="space-y-1">
            <div v-for="(log, i) in logs" :key="i"
                class="font-mono text-xs p-2 rounded"
                :class="log.level === 'error' ? 'bg-red-50 text-red-800' : 'bg-yellow-50 text-yellow-800'">
                <span class="text-gray-400">{{ log.timestamp.slice(11, 19) }}</span>
                <span class="font-bold mx-1 uppercase">{{ log.level }}</span>
                <span>{{ log.message }}</span>
            </div>
        </div>
    </div>
</template>
