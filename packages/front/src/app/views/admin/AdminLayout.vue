<script setup lang="ts">
import { ref, onMounted } from "vue";
import { authClient } from "../../../lib/auth-client";
import { useRouter, useRoute, RouterView } from "vue-router";
import { useI18n } from "vue-i18n";
import {
    LayoutDashboard,
    Router as RouteIcon,
    MapPin,
    Building2,
    RefreshCw,
    Bell,
    FileText,
    Bus,
    LogOut,
} from "lucide-vue-next";

const router = useRouter();
const route = useRoute();
const { t } = useI18n();
const session = ref<any>(null);
const checking = ref(true);

const items = [
    { to: "/admin", labelKey: "admin.nav.dashboard", Icon: LayoutDashboard, exact: true },
    { to: "/admin/lines", labelKey: "admin.nav.lines", Icon: RouteIcon },
    { to: "/admin/stops", labelKey: "admin.nav.stops", Icon: MapPin },
    { to: "/admin/providers", labelKey: "admin.nav.providers", Icon: Building2 },
    { to: "/admin/sync", labelKey: "admin.nav.sync", Icon: RefreshCw },
    { to: "/admin/avisos", labelKey: "admin.nav.notices", Icon: Bell },
    { to: "/admin/logs", labelKey: "admin.nav.logs", Icon: FileText },
];

onMounted(async () => {
    try {
        const result = await authClient.getSession();
        session.value = result?.data;
        if (!session.value?.user || (session.value.user as any).role !== "admin") {
            router.replace("/admin/login");
            return;
        }
    } catch {
        router.replace("/admin/login");
        return;
    } finally {
        checking.value = false;
    }
});

async function logout() {
    await authClient.signOut();
    router.push("/admin/login");
}

function isActive(to: string, exact?: boolean) {
    const path = route.path;
    return exact ? path === to : path === to || path.startsWith(to + "/");
}
</script>

<template>
    <div v-if="checking" class="min-h-screen flex items-center justify-center bg-admin-background">
        <p class="text-admin-muted-foreground text-sm">{{ t('admin.common.checking') }}</p>
    </div>
    <div v-else-if="session" class="h-screen flex bg-admin-background/60 text-admin-foreground">
        <aside class="hidden md:flex md:flex-col md:w-64 md:shrink-0 md:min-h-screen md:sticky md:top-0 md:h-screen bg-admin-card border-r border-admin-border">
            <div class="px-5 py-5 border-b border-admin-border">
                <router-link to="/admin" class="flex items-center gap-2.5">
                    <div class="h-9 w-9 rounded-xl bg-admin-primary text-admin-primary-foreground grid place-items-center shadow-sm">
                        <Bus class="h-5 w-5" stroke-width="2.4" />
                    </div>
                    <div class="min-w-0">
                        <p class="text-[11px] font-semibold uppercase tracking-[0.16em] text-admin-muted-foreground">Admin</p>
                        <p class="text-sm font-bold truncate">bus.eus {{ t('admin.common.console') }}</p>
                    </div>
                </router-link>
            </div>

            <nav class="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
                <router-link
                    v-for="{ to, labelKey, Icon, exact } in items"
                    :key="to"
                    :to="to"
                    :class="[
                        'flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors',
                        isActive(to, exact)
                            ? 'bg-admin-primary text-admin-primary-foreground shadow-sm shadow-admin-primary/20'
                            : 'text-admin-foreground/70 hover:text-admin-foreground hover:bg-admin-primary-soft',
                    ]"
                >
                    <Icon class="h-4.5 w-4.5" stroke-width="2.2" />
                    <span>{{ t(labelKey) }}</span>
                </router-link>
            </nav>

            <div class="p-3 border-t border-admin-border space-y-1">
                <button
                    @click="logout"
                    class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-admin-destructive hover:bg-admin-destructive/10 transition-colors w-full"
                >
                    <LogOut class="h-4.5 w-4.5" stroke-width="2.2" />
                    <span>{{ t('admin.nav.logout') }}</span>
                </button>
                <router-link
                    to="/"
                    class="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-admin-muted-foreground hover:text-admin-primary transition-colors"
                >
                    ← {{ t('admin.common.backToApp') }}
                </router-link>
            </div>
        </aside>

        <!-- Mobile header -->
        <div class="md:hidden fixed top-0 left-0 right-0 z-50 bg-admin-card border-b border-admin-border px-4 py-3 flex items-center justify-between">
            <div class="flex items-center gap-2.5">
                <div class="h-8 w-8 rounded-lg bg-admin-primary text-admin-primary-foreground grid place-items-center">
                    <Bus class="h-4 w-4" stroke-width="2.4" />
                </div>
                <span class="text-sm font-bold">bus.eus</span>
            </div>
            <select
                :value="route.path"
                @change="(e) => router.push((e.target as HTMLSelectElement).value)"
                class="bg-admin-muted border border-admin-border rounded-lg text-xs px-2 py-1.5"
            >
                <option v-for="item in items" :key="item.to" :value="item.to">{{ t(item.labelKey) }}</option>
            </select>
        </div>

        <main class="flex-1 min-w-0 md:pt-0 pt-14 overflow-y-auto">
            <RouterView />
        </main>
    </div>
</template>
