<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";
import { Search, Terminal } from "lucide-vue-next";

interface LogEntry {
    level: "info" | "warn" | "error" | "debug";
    message: string;
    timestamp: string;
    data?: unknown;
}

type Level = "info" | "warn" | "error" | "debug";

const logs = ref<LogEntry[]>([]);
const loading = ref(true);
const q = ref("");
const activeLevel = ref<Level | null>(null);

const levels: Level[] = ["info", "warn", "error", "debug"];

onMounted(async () => {
    const { data: session } = await authClient.getSession();
    if (!session) {
        loading.value = false;
        return;
    }
    const res = await fetch(`${API_URL}/api/admin/logs`, {
        headers: { Authorization: `Bearer ${session.session.token}` },
    });
    if (res.ok) {
        const data: LogEntry[] = await res.json();
        logs.value = data;
    }
    loading.value = false;
});

const filtered = computed(() => {
    const query = q.value.toLowerCase().trim();
    return logs.value.filter((l) => {
        if (activeLevel.value && l.level !== activeLevel.value) return false;
        if (!query) return true;
        const text = `${l.message} ${typeof l.data === "string" ? l.data : ""}`.toLowerCase();
        return text.includes(query);
    });
});

function levelClasses(level: Level) {
    const map: Record<Level, string> = {
        info: "bg-sky-50 text-sky-700",
        warn: "bg-amber-50 text-amber-700",
        error: "bg-rose-50 text-rose-700",
        debug: "bg-admin-muted text-admin-muted-foreground",
    };
    return map[level];
}

function formatTime(timestamp: string) {
    return timestamp.slice(11, 19);
}

function toggleLevel(level: Level) {
    activeLevel.value = activeLevel.value === level ? null : level;
}
</script>

<template>
    <div class="p-6 lg:p-8 space-y-6">
        <header class="flex flex-wrap items-end justify-between gap-4">
            <div>
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-admin-primary">Sistema</p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight text-admin-foreground">Logs</h1>
                <p class="text-sm text-admin-muted-foreground">Actividad reciente del backend, sincronizaciones y API.</p>
            </div>
        </header>

        <div class="bg-admin-card border border-admin-border/70 rounded-2xl shadow-sm overflow-hidden">
            <div class="p-4 border-b border-admin-border/70 flex flex-wrap items-center gap-3">
                <div class="relative flex-1 min-w-[220px] max-w-md">
                    <Search class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-admin-muted-foreground" />
                    <input
                        v-model="q"
                        placeholder="Filtrar por origen o mensaje"
                        class="w-full h-10 pl-10 pr-3 rounded-xl bg-admin-muted/60 text-sm text-admin-foreground outline-none focus:ring-2 focus:ring-admin-primary/30 border border-transparent"
                    />
                </div>
                <div class="flex items-center gap-1.5">
                    <button
                        @click="activeLevel = null"
                        class="h-8 px-3 rounded-full text-xs font-semibold transition-colors"
                        :class="
                            activeLevel === null
                                ? 'bg-admin-primary text-admin-primary-foreground'
                                : 'bg-admin-muted text-admin-muted-foreground hover:bg-admin-primary-soft'
                        "
                    >
                        Todos
                    </button>
                    <button
                        v-for="lv in levels"
                        :key="lv"
                        @click="toggleLevel(lv)"
                        class="h-8 px-3 rounded-full text-xs font-semibold uppercase transition-colors"
                        :class="
                            activeLevel === lv
                                ? 'bg-admin-primary text-admin-primary-foreground'
                                : 'bg-admin-muted text-admin-muted-foreground hover:bg-admin-primary-soft'
                        "
                    >
                        {{ lv }}
                    </button>
                </div>
            </div>

            <div class="font-mono text-xs">
                <div v-if="loading" class="px-5 py-10 text-center text-admin-muted-foreground">
                    Cargando logs...
                </div>
                <div
                    v-for="(l, i) in filtered"
                    :key="i"
                    class="grid grid-cols-[80px_80px_1fr] md:grid-cols-[90px_80px_220px_1fr] gap-3 px-5 py-2 border-t border-admin-border/60 hover:bg-admin-primary-soft/40"
                >
                    <span class="text-admin-muted-foreground">{{ formatTime(l.timestamp) }}</span>
                    <span
                        class="inline-flex items-center justify-center h-5 rounded text-[10px] font-bold uppercase"
                        :class="levelClasses(l.level)"
                    >
                        {{ l.level }}
                    </span>
                    <span class="hidden md:block text-admin-primary font-semibold truncate">{{ l.message }}</span>
                    <span class="truncate text-admin-foreground">
                        <span class="md:hidden text-admin-primary font-semibold mr-2">{{ l.message }}</span>
                        {{ typeof l.data === "string" ? l.data : l.data ? JSON.stringify(l.data) : "" }}
                    </span>
                </div>
                <div
                    v-if="!loading && filtered.length === 0"
                    class="px-5 py-10 text-center text-admin-muted-foreground flex flex-col items-center gap-2"
                >
                    <Terminal class="h-5 w-5" />
                    Sin resultados
                </div>
            </div>
        </div>
    </div>
</template>
