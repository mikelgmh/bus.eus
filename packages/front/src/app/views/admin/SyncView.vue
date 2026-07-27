<script setup lang="ts">
import { ref, onMounted, nextTick } from "vue";
import {
    RefreshCw,
    CheckCircle2,
    AlertTriangle,
    XCircle,
    Play,
    Trash2,
    Loader2,
} from "lucide-vue-next";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";

interface LogEntry {
    type: "start" | "info" | "success" | "error" | "done" | "warn" | "section";
    message: string;
    data?: unknown;
    timestamp: string;
}

type SyncStatus = "ok" | "warn" | "err" | "none";

interface Service {
    key: string;
    label: string;
    desc: string;
    lastSync: string;
    interval: string;
    status: SyncStatus;
}

interface CompanyBlock {
    id: string;
    name: string;
    color: string;
    services: Service[];
}

const serviceStatus = ref<CompanyBlock[]>([]);
const loading = ref(true);
const syncingServices = ref<Set<string>>(new Set());
const logs = ref<LogEntry[]>([]);
const terminalRef = ref<HTMLDivElement>();

// serviceStatus already includes provider id from the backend

function serviceSyncKey(companyId: string, serviceKey: string) {
    return `${companyId}:${serviceKey}`;
}

function isSyncing(companyId: string, serviceKey: string) {
    return syncingServices.value.has(serviceSyncKey(companyId, serviceKey));
}

function setSyncing(companyId: string, serviceKey: string, value: boolean) {
    const key = serviceSyncKey(companyId, serviceKey);
    if (value) syncingServices.value.add(key);
    else syncingServices.value.delete(key);
}

async function fetchStatus() {
    const token = await getToken();
    if (!token) return;
    try {
        const res = await fetch(`${API_URL}/api/admin/services-status?_t=${Date.now()}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) serviceStatus.value = await res.json();
    } catch (e) {
        console.error(e);
    }
}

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

async function connectStream(url: string, syncKey: string) {
    const token = await getToken();
    if (!token) return;
    try {
        const res = await fetch(`${API_URL}${url}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
            addLog("error", `Error ${res.status}: ${res.statusText}`);
            return;
        }
        const reader = res.body?.getReader();
        if (!reader) {
            addLog("error", "No se pudo leer la respuesta del servidor");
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
                        setSyncing(syncKey.split(":")[0], syncKey.split(":")[1], false);
                        await fetchStatus();
                        return;
                    }
                } catch {
                    addLog("info", trimmed);
                }
            }
        }
    } catch (e: any) {
        addLog("error", `Error de conexión: ${e?.message || "Error desconocido"}`);
    } finally {
        setSyncing(syncKey.split(":")[0], syncKey.split(":")[1], false);
        await fetchStatus();
    }
}

async function startSync(url: string, streamUrl: string, syncKey: string) {
    const token = await getToken();
    if (!token) return;
    setSyncing(syncKey.split(":")[0], syncKey.split(":")[1], true);
    logs.value = [];
    addLog("start", "Iniciando sincronización...");
    try {
        const res = await fetch(`${API_URL}${url}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
            addLog("error", `Error ${res.status}: ${res.statusText}`);
            setSyncing(syncKey.split(":")[0], syncKey.split(":")[1], false);
            await fetchStatus();
            return;
        }
        await connectStream(streamUrl, syncKey);
    } catch (e: any) {
        addLog("error", `Error: ${e?.message || "Error desconocido"}`);
        setSyncing(syncKey.split(":")[0], syncKey.split(":")[1], false);
        await fetchStatus();
    }
}

async function syncService(companyId: string, serviceKey: string) {
    const serviceMap: Record<string, string> = {
        gtfs: "gtfs",
        "gtfs-rt": "trips",
        "posiciones-de-vehiculos": "vehicles",
        "alertas-de-servicio": "alerts",
    };
    const endpoint = serviceMap[serviceKey];
    if (!endpoint) return;

    const token = await getToken();
    if (!token) return;
    setSyncing(companyId, serviceKey, true);
    try {
        const res = await fetch(`${API_URL}/api/admin/sync/${companyId}/${endpoint}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
            const body = await res.json().catch(() => null);
            if (body && body.success === false) {
                addLog("error", `Error sincronizando ${serviceKey} de ${companyId}: ${body.error || "Error desconocido"}`);
            }
        } else {
            addLog("error", `Error ${res.status} sincronizando ${serviceKey} de ${companyId}`);
        }
    } catch (e: any) {
        addLog("error", `Error sincronizando ${serviceKey} de ${companyId}: ${e?.message || "Error desconocido"}`);
    } finally {
        setSyncing(companyId, serviceKey, false);
        await fetchStatus();
    }
}

function syncAllGtfs() {
    startSync("/api/admin/sync", "/api/admin/sync/stream", "all:gtfs");
}

async function deleteAllData() {
    if (
        !confirm(
            "¿Eliminar todos los datos? Las líneas, paradas, horarios... Se borrará todo. Luego tendrás que sincronizar de nuevo."
        )
    )
        return;
    const token = await getToken();
    if (!token) return;
    setSyncing("all", "delete", true);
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
    setSyncing("all", "delete", false);
}

onMounted(async () => {
    await fetchStatus();
    loading.value = false;
});
</script>

<template>
    <div class="p-6 lg:p-8 space-y-6">
        <header class="flex flex-wrap items-end justify-between gap-4">
            <div>
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-admin-primary">Datos</p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight text-admin-foreground">Sincronización</h1>
                <p class="text-sm text-admin-muted-foreground">
                    Estado y última actualización de cada servicio de cada compañía.
                </p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
                <button
                    @click="syncAllGtfs"
                    :disabled="isSyncing('all', 'gtfs')"
                    class="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-admin-primary text-admin-primary-foreground text-sm font-semibold shadow-sm hover:bg-admin-primary-glow transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': isSyncing('all', 'gtfs') }" /> Sincronizar todo GTFS
                </button>
                <button
                    @click="deleteAllData"
                    :disabled="isSyncing('all', 'delete')"
                    class="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-admin-destructive text-admin-destructive-foreground text-sm font-semibold shadow-sm hover:bg-admin-destructive/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    <Trash2 class="h-4 w-4" /> Eliminar todo
                </button>
            </div>
        </header>

        <div v-if="loading" class="text-admin-muted-foreground text-sm">Cargando...</div>

        <div v-else class="space-y-5">
            <section
                v-for="company in serviceStatus"
                :key="company.id"
                class="bg-admin-card border border-admin-border/70 rounded-2xl shadow-sm overflow-hidden"
            >
                <header class="px-5 py-4 border-b border-admin-border/70 flex items-center gap-3">
                    <span class="h-3 w-3 rounded-full" :style="{ backgroundColor: company.color }" />
                    <h2 class="font-bold tracking-tight text-admin-foreground">{{ company.name }}</h2>
                    <span class="text-xs text-admin-muted-foreground">· {{ company.services.length }} servicios</span>
                </header>
                <div
                    class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-admin-border/60"
                >
                    <div v-for="s in company.services" :key="s.key" class="p-4 flex flex-col gap-3">
                        <div class="flex items-start justify-between gap-2">
                            <div class="min-w-0">
                                <p class="font-semibold text-sm text-admin-foreground">{{ s.label }}</p>
                                <p class="text-xs text-admin-muted-foreground truncate">{{ s.desc }}</p>
                            </div>
                            <span
                                v-if="s.status === 'ok'"
                                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700"
                            >
                                <CheckCircle2 class="h-3 w-3" /> OK
                            </span>
                            <span
                                v-else-if="s.status === 'warn'"
                                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700"
                            >
                                <AlertTriangle class="h-3 w-3" /> Retraso
                            </span>
                            <span
                                v-else-if="s.status === 'none'"
                                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600"
                            >
                                <XCircle class="h-3 w-3" /> Pendiente
                            </span>
                            <span
                                v-else
                                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700"
                            >
                                <XCircle class="h-3 w-3" /> Error
                            </span>
                        </div>
                        <div class="flex items-end justify-between mt-auto">
                            <div>
                                <p
                                    class="text-[11px] uppercase tracking-wider text-admin-muted-foreground font-semibold"
                                >
                                    Última sync
                                </p>
                                <p class="text-sm font-semibold text-admin-foreground">{{ s.lastSync }}</p>
                                <p class="text-[11px] text-admin-muted-foreground">cada {{ s.interval }}</p>
                            </div>
                            <button
                                @click="syncService(company.id, s.key)"
                                :disabled="isSyncing(company.id, s.key)"
                                class="h-8 w-8 grid place-items-center rounded-lg bg-admin-primary-soft text-admin-primary hover:bg-admin-primary hover:text-admin-primary-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                :aria-label="`Forzar sincronización de ${s.label}`"
                            >
                                <Loader2 v-if="isSyncing(company.id, s.key)" class="h-3.5 w-3.5 animate-spin" />
                                <Play v-else class="h-3.5 w-3.5" />
                            </button>
                        </div>
                    </div>
                </div>
            </section>

            <div v-if="!serviceStatus.length" class="text-admin-muted-foreground text-sm">
                No hay compañías configuradas.
            </div>
        </div>

        <div
            v-if="logs.length"
            ref="terminalRef"
            class="mt-4 bg-gray-950 text-green-400 rounded-xl p-4 font-mono text-xs leading-relaxed overflow-auto max-h-96 border border-gray-800"
        >
            <div v-for="(log, i) in logs" :key="i" class="whitespace-pre-wrap">
                <span class="text-gray-500">{{ log.timestamp.slice(11, 19) }}</span>
                <span v-if="log.type === 'start'" class="text-blue-400"> │ ▶</span>
                <span v-else-if="log.type === 'section'" class="text-white font-bold"> │ ▸</span>
                <span v-else-if="log.type === 'info'" class="text-gray-400"> │</span>
                <span v-else-if="log.type === 'success'" class="text-green-400"> │ ✓</span>
                <span v-else-if="log.type === 'error'" class="text-red-400"> │ ✗</span>
                <span v-else-if="log.type === 'warn'" class="text-yellow-400"> │ ⚠</span>
                <span v-else-if="log.type === 'done'" class="text-yellow-400"> │ ●</span>
                <span
                    :class="{
                        'text-blue-300': log.type === 'start',
                        'text-white font-bold': log.type === 'section',
                        'text-green-300': log.type === 'success',
                        'text-red-300': log.type === 'error',
                        'text-yellow-300': log.type === 'warn' || log.type === 'done',
                    }"
                >
                    {{ log.message }}</span
                >
            </div>
        </div>
    </div>
</template>
