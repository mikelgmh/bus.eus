<script setup lang="ts">
import { ref, onMounted, nextTick } from "vue";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";

interface LogEntry {
    type: "start" | "info" | "success" | "error" | "done" | "warn" | "section";
    message: string;
    data?: unknown;
    timestamp: string;
}

const providers = ref<{ id: string; name: string }[]>([]);
const loading = ref(true);
const syncing = ref(false);
const logs = ref<LogEntry[]>([]);
const terminalRef = ref<HTMLDivElement>();

function addLog(type: LogEntry["type"], message: string, data?: unknown) {
    logs.value.push({ type, message, data, timestamp: new Date().toISOString() });
    nextTick(() => {
        if (terminalRef.value) {
            terminalRef.value.scrollTop = terminalRef.value.scrollHeight;
        }
    });
}

async function getToken() {
    const { data: session } = await authClient.getSession();
    return session?.session.token || null;
}

async function startSyncStream(url: string) {
    const token = await getToken();
    if (!token) return;
    syncing.value = true;
    logs.value = [];
    addLog("start", "Conectando...");

    try {
        const res = await fetch(`${API_URL}${url}`, {
            headers: { Authorization: `Bearer ${token}` },
        });

        if (!res.ok) {
            addLog("error", `Error ${res.status}: ${res.statusText}`);
            syncing.value = false;
            return;
        }

        const reader = res.body?.getReader();
        if (!reader) {
            addLog("error", "No se pudo leer la respuesta del servidor");
            syncing.value = false;
            return;
        }

        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed || !trimmed.startsWith("data: ")) continue;
                try {
                    const data = JSON.parse(trimmed.slice(6)) as LogEntry;
                    addLog(data.type, data.message, data.data);
                    if (data.type === "done") {
                        syncing.value = false;
                        return;
                    }
                } catch {
                    addLog("info", trimmed);
                }
            }
        }
    } catch (e: any) {
        addLog("error", `Error de conexión: ${e?.message || "Error desconocido"}`);
    }
    syncing.value = false;
}

function syncSingle(company: string) {
    startSyncStream(`/api/admin/sync/${company}/stream`);
}

function syncAll() {
    startSyncStream("/api/admin/sync/stream");
}

async function deleteAllData() {
    if (!confirm("¿Eliminar todos los datos? Las líneas, paradas, horarios... Se borrará todo. Luego tendrás que sincronizar de nuevo.")) return;
    const token = await getToken();
    if (!token) return;
    syncing.value = true;
    logs.value = [];
    addLog("start", "Eliminando todos los datos...");
    try {
        const res = await fetch(`${API_URL}/api/admin/data`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) addLog("done", "Datos eliminados correctamente. Ahora sincroniza.");
        else addLog("error", `Error ${res.status}: ${res.statusText}`);
    } catch (e: any) {
        addLog("error", `Error: ${e?.message || "Error desconocido"}`);
    }
    syncing.value = false;
}

onMounted(async () => {
    const token = await getToken();
    if (!token) { loading.value = false; return; }
    const res = await fetch(`${API_URL}/api/admin/providers`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) providers.value = await res.json();
    loading.value = false;
});
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-6">Sincronizar</h2>

        <div v-if="loading" class="text-gray-500">Cargando...</div>

        <div v-else class="flex flex-col gap-4">
            <div v-for="p in providers" :key="p.id"
                class="bg-white rounded-xl p-5 border border-gray-100 shadow-sm flex items-center justify-between">
                <div>
                    <p class="font-bold text-gray-900">{{ p.name }}</p>
                    <p class="text-sm text-gray-500">{{ p.id }}</p>
                </div>
                <button @click="syncSingle(p.id)" :disabled="syncing"
                    class="px-4 py-2 bg-primary text-white text-sm font-bold rounded-lg active:scale-95 transition-transform disabled:opacity-50">
                    Sincronizar
                </button>
            </div>

            <div class="mt-4 pt-4 border-t border-gray-200 flex gap-3">
                <button @click="syncAll" :disabled="syncing"
                    class="px-6 py-3 bg-gray-900 text-white font-bold rounded-xl active:scale-95 transition-transform disabled:opacity-50">
                    {{ syncing ? "Sincronizando..." : "Sincronizar todas" }}
                </button>
                <button @click="deleteAllData" :disabled="syncing"
                    class="px-6 py-3 bg-red-600 text-white font-bold rounded-xl active:scale-95 transition-transform disabled:opacity-50">
                    Eliminar todo
                </button>
            </div>

            <div v-if="logs.length"
                ref="terminalRef"
                class="mt-4 bg-gray-950 text-green-400 rounded-xl p-4 font-mono text-xs leading-relaxed overflow-auto max-h-96 border border-gray-800">
                <div v-for="(log, i) in logs" :key="i" class="whitespace-pre-wrap">
                    <span class="text-gray-500">{{ log.timestamp.slice(11, 19) }}</span>
                    <span v-if="log.type === 'start'" class="text-blue-400"> │ ▶</span>
                    <span v-else-if="log.type === 'section'" class="text-white font-bold"> │ ▸</span>
                    <span v-else-if="log.type === 'info'" class="text-gray-400"> │</span>
                    <span v-else-if="log.type === 'success'" class="text-green-400"> │ ✓</span>
                    <span v-else-if="log.type === 'error'" class="text-red-400"> │ ✗</span>
                    <span v-else-if="log.type === 'warn'" class="text-yellow-400"> │ ⚠</span>
                    <span v-else-if="log.type === 'done'" class="text-yellow-400"> │ ●</span>
                    <span :class="{
                        'text-blue-300': log.type === 'start',
                        'text-white font-bold': log.type === 'section',
                        'text-green-300': log.type === 'success',
                        'text-red-300': log.type === 'error',
                        'text-yellow-300': log.type === 'warn' || log.type === 'done',
                    }"> {{ log.message }}</span>
                </div>
            </div>
        </div>
    </div>
</template>
