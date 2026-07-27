<script setup lang="ts">
import { ref, onMounted } from "vue";
import { Building2, Plus, Globe } from "lucide-vue-next";
import { authClient } from "../../../lib/auth-client";
import { API_URL } from "../../../lib/api-url";

interface Company {
    id: string;
    name: string;
    color: string;
    url: string;
    lines: number;
    stops: number;
}

const companies = ref<Company[]>([]);
const loading = ref(true);

async function getToken() {
    const { data: session } = await authClient.getSession();
    return session?.session.token || null;
}

onMounted(async () => {
    const token = await getToken();
    if (!token) {
        loading.value = false;
        return;
    }
    try {
        const res = await fetch(`${API_URL}/api/admin/companies`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) companies.value = await res.json();
    } catch (e) {
        console.error(e);
    } finally {
        loading.value = false;
    }
});
</script>

<template>
    <div class="p-6 lg:p-8 space-y-6">
        <header class="flex flex-wrap items-end justify-between gap-4">
            <div>
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-admin-primary">Operadores</p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight text-admin-foreground">Compañías</h1>
                <p class="text-sm text-admin-muted-foreground">Operadores integrados en la plataforma.</p>
            </div>
            <button
                class="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-admin-primary text-admin-primary-foreground text-sm font-semibold shadow-sm hover:bg-admin-primary-glow transition-colors"
            >
                <Plus class="h-4 w-4" /> Nueva compañía
            </button>
        </header>

        <div v-if="loading" class="text-admin-muted-foreground text-sm">Cargando...</div>

        <div v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            <div
                v-for="c in companies"
                :key="c.id"
                class="bg-admin-card border border-admin-border/70 rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow"
            >
                <div class="flex items-center gap-3">
                    <div
                        class="h-12 w-12 rounded-2xl grid place-items-center text-white shadow-sm"
                        :style="{ backgroundColor: c.color }"
                    >
                        <Building2 class="h-6 w-6" />
                    </div>
                    <div class="min-w-0">
                        <p class="font-bold tracking-tight text-admin-foreground">{{ c.name }}</p>
                        <p class="text-xs text-admin-muted-foreground flex items-center gap-1">
                            <Globe class="h-3 w-3" /> {{ c.url }}
                        </p>
                    </div>
                </div>
                <div class="mt-4 grid grid-cols-2 gap-3">
                    <div class="p-3 rounded-xl bg-admin-primary-soft/60">
                        <p class="text-xs text-admin-muted-foreground">Líneas</p>
                        <p class="text-lg font-bold text-admin-primary">{{ c.lines }}</p>
                    </div>
                    <div class="p-3 rounded-xl bg-admin-primary-soft/60">
                        <p class="text-xs text-admin-muted-foreground">Paradas</p>
                        <p class="text-lg font-bold text-admin-primary">{{ c.stops }}</p>
                    </div>
                </div>
            </div>
            <div v-if="!companies.length" class="col-span-full text-admin-muted-foreground text-sm">
                No hay compañías registradas.
            </div>
        </div>
    </div>
</template>
