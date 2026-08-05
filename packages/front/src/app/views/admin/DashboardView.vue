<script setup lang="ts">
import { ref, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";
import { Bus, MapPin, Building2, AlertTriangle, TrendingUp, TrendingDown, Activity, Users } from "lucide-vue-next";

interface DashboardStats {
    lines: number;
    stops: number;
    operators: number;
    companies: string[];
    vehiclePositions: number;
    uptime: number;
    recentSyncs: { service: string; when: string; status: "ok" | "warn" | "err" | "none" }[];
    usage: { hour: string; value: number }[];
}

const { t } = useI18n();
const stats = ref<DashboardStats | null>(null);
const loading = ref(true);

onMounted(async () => {
    const { data: session } = await authClient.getSession();
    if (!session) { loading.value = false; return; }
    const res = await fetch(`${API_URL}/api/admin/dashboard-stats`, {
        headers: { Authorization: `Bearer ${session.session.token}` },
    });
    if (res.ok) stats.value = await res.json();
    loading.value = false;
});

const metrics = ref([
    { labelKey: "admin.dashboard.activeLines", key: "lines", delta: "+0", up: true, Icon: Bus, tint: "primary" },
    { labelKey: "admin.dashboard.stops", key: "stops", delta: "+0", up: true, Icon: MapPin, tint: "primary" },
    { labelKey: "admin.dashboard.companies", key: "companies", delta: "0", up: true, Icon: Building2, tint: "primary" },
    { labelKey: "admin.dashboard.activeAlerts", key: "notices", delta: "0", up: false, Icon: AlertTriangle, tint: "warning" },
]);

function metricValue(key: string) {
    if (!stats.value) return "—";
    if (key === "companies") return String(stats.value.companies?.length ?? 0);
    if (key === "notices") return "—";
    return String((stats.value as any)[key] ?? 0);
}
</script>

<template>
    <div class="p-6 lg:p-8 space-y-6">
        <header class="flex flex-wrap items-end justify-between gap-4">
            <div>
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-admin-primary">{{ t('admin.dashboard.summary') }}</p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight text-admin-foreground">{{ t('admin.dashboard.title') }}</h1>
                <p class="text-sm text-admin-muted-foreground">{{ t('admin.dashboard.summary') }}</p>
            </div>
            <div class="flex items-center gap-2 text-xs font-medium text-admin-muted-foreground">
                <span class="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                {{ t('admin.dashboard.systemsOperational') }}
            </div>
        </header>

        <div v-if="loading" class="text-admin-muted-foreground">{{ t('admin.common.loading') }}</div>
        <template v-else-if="stats">
            <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div
                    v-for="m in metrics"
                    :key="m.labelKey"
                    class="bg-admin-card border border-admin-border/70 rounded-2xl p-5 shadow-sm"
                >
                    <div class="flex items-center justify-between">
                        <div
                            :class="[
                                'h-10 w-10 rounded-xl grid place-items-center',
                                m.tint === 'warning'
                                    ? 'bg-admin-warning/25 text-admin-warning-foreground'
                                    : 'bg-admin-primary-soft text-admin-primary',
                            ]"
                        >
                            <component :is="m.Icon" class="h-5 w-5" stroke-width="2.2" />
                        </div>
                        <span
                            :class="[
                                'inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full',
                                m.up ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700',
                            ]"
                        >
                            <component :is="m.up ? TrendingUp : TrendingDown" class="h-3 w-3" />
                            {{ m.delta }}
                        </span>
                    </div>
                    <p class="mt-4 text-2xl font-bold tracking-tight text-admin-foreground">{{ metricValue(m.key) }}</p>
                    <p class="text-xs text-admin-muted-foreground mt-0.5">{{ t(m.labelKey) }}</p>
                </div>
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div class="lg:col-span-2 bg-admin-card border border-admin-border/70 rounded-2xl p-5 shadow-sm">
                    <div class="flex items-center justify-between mb-4">
                        <div>
                            <h2 class="text-sm font-bold text-admin-foreground">{{ t('admin.dashboard.usagePerTime') }}</h2>
                            <p class="text-xs text-admin-muted-foreground">{{ t('admin.dashboard.apiQueriesToday') }}</p>
                        </div>
                        <Activity class="h-4 w-4 text-admin-primary" />
                    </div>
                    <div class="flex items-end gap-2 h-48">
                        <div
                            v-for="u in stats.usage"
                            :key="u.hour"
                            class="flex-1 flex flex-col items-center gap-2"
                        >
                            <div class="w-full flex-1 flex items-end">
                                <div
                                    class="w-full rounded-t-lg bg-gradient-to-t from-admin-primary to-admin-primary-glow"
                                    :style="{ height: `${u.value}%` }"
                                />
                            </div>
                            <span class="text-[10px] font-medium text-admin-muted-foreground">{{ u.hour }}h</span>
                        </div>
                    </div>
                </div>

                <div class="bg-admin-card border border-admin-border/70 rounded-2xl p-5 shadow-sm">
                    <div class="flex items-center justify-between mb-4">
                        <h2 class="text-sm font-bold text-admin-foreground">{{ t('admin.dashboard.recentSyncs') }}</h2>
                        <Users class="h-4 w-4 text-admin-primary" />
                    </div>
                    <ul class="space-y-3">
                        <li v-for="s in stats.recentSyncs.slice(0, 8)" :key="s.service" class="flex items-center gap-3">
                            <span
                                :class="[
                                    'h-2 w-2 rounded-full',
                                    s.status === 'ok' ? 'bg-emerald-500' : s.status === 'warn' ? 'bg-amber-500' : s.status === 'none' ? 'bg-slate-400' : 'bg-rose-500',
                                ]"
                            />
                            <div class="flex-1 min-w-0">
                                <p class="text-sm font-medium truncate text-admin-foreground">{{ s.service }}</p>
                                <p class="text-xs text-admin-muted-foreground">{{ s.when }}</p>
                            </div>
                        </li>
                        <li v-if="!stats.recentSyncs.length" class="text-sm text-admin-muted-foreground">{{ t('admin.dashboard.noRecentSyncs') }}</li>
                    </ul>
                </div>
            </div>

            <div class="bg-admin-card border border-admin-border/70 rounded-2xl p-5 shadow-sm">
                <h2 class="text-sm font-bold text-admin-foreground mb-2">{{ t('admin.dashboard.serverStatus') }}</h2>
                <p class="text-sm text-admin-muted-foreground">{{ t('admin.dashboard.uptimeMinutes', { count: Math.round(stats.uptime / 60) }) }}</p>
                <div class="flex gap-2 flex-wrap mt-3">
                    <span
                        v-for="c in stats.companies"
                        :key="c"
                        class="px-3 py-1 bg-admin-primary/10 text-admin-primary text-sm font-bold rounded-lg"
                    >{{ c }}</span>
                </div>
            </div>
        </template>
        <div v-else class="text-admin-destructive">{{ t('admin.dashboard.loadError') }}</div>
    </div>
</template>
