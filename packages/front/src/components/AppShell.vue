<script setup lang="ts">
import { getCurrentInstance } from "vue";
import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";
import { createPinia } from "pinia";
import BottomNav from "../app/BottomNav.vue";
import ConsentModal from "./ConsentModal.vue";
import OfflineBanner from "./OfflineBanner.vue";
import PwaInstallBanner from "./pwa/PwaInstallBanner.vue";
import PwaUpdatePrompt from "./pwa/PwaUpdatePrompt.vue";

const routes: RouteRecordRaw[] = [
    {
        path: "/",
        name: "mapa",
        meta: { depth: 0 },
        component: () => import("../app/views/MapaView.vue"),
    },
    {
        path: "/lineas",
        name: "lineas",
        meta: { depth: 1 },
        component: () => import("../app/views/LineasView.vue"),
    },
    {
        path: "/planificador",
        redirect: "/ruta",
    },
    {
        path: "/ruta",
        name: "ruta",
        meta: { depth: 1 },
        component: () => import("../app/views/ruta/PlanRutaView.vue"),
    },
    {
        path: "/ruta/resultados",
        name: "ruta-resultados",
        meta: { depth: 2 },
        component: () => import("../app/views/ruta/RutasView.vue"),
    },
    {
        path: "/ruta/detalle/:idx",
        name: "ruta-detalle",
        meta: { depth: 3 },
        component: () => import("../app/views/ruta/RutaDetalleView.vue"),
    },
    {
        path: "/lineas/:code",
        name: "linea-detalle",
        meta: { depth: 2 },
        component: () => import("../app/views/LineaDetalleView.vue"),
    },
    {
        path: "/paradas/:code",
        name: "parada-detalle",
        meta: { depth: 2 },
        component: () => import("../app/views/ParadaDetalleView.vue"),
    },
    {
        path: "/favoritos",
        name: "favoritos",
        meta: { depth: 1 },
        component: () => import("../app/views/FavoritosView.vue"),
    },
    {
        path: "/ajustes",
        name: "ajustes",
        meta: { depth: 1 },
        component: () => import("../app/views/AjustesView.vue"),
    },
    {
        path: "/admin/login",
        name: "admin-login",
        meta: { depth: 2 },
        component: () => import("../app/views/admin/LoginView.vue"),
    },
    {
        path: "/admin",
        meta: { depth: 2 },
        component: () => import("../app/views/admin/AdminLayout.vue"),
        children: [
            { path: "", name: "admin-dashboard", meta: { depth: 2 }, component: () => import("../app/views/admin/DashboardView.vue") },
            { path: "sync", name: "admin-sync", meta: { depth: 2 }, component: () => import("../app/views/admin/SyncView.vue") },
            { path: "lines", name: "admin-lines", meta: { depth: 2 }, component: () => import("../app/views/admin/LinesView.vue") },
            { path: "stops", name: "admin-stops", meta: { depth: 2 }, component: () => import("../app/views/admin/StopsView.vue") },
            { path: "providers", name: "admin-providers", meta: { depth: 2 }, component: () => import("../app/views/admin/ProvidersView.vue") },
            { path: "logs", name: "admin-logs", meta: { depth: 2 }, component: () => import("../app/views/admin/LogsView.vue") },
            { path: "avisos", name: "admin-avisos", meta: { depth: 2 }, component: () => import("../app/views/admin/NoticesView.vue") },
        ],
    },
    {
        path: "/:pathMatch(.*)*",
        name: "catch-all",
        redirect: "/",
    },
];

const router = createRouter({
    history: createWebHistory(),
    routes,
});

const app = getCurrentInstance()!.appContext.app;
app.use(router);
app.use(createPinia());

const route = useRoute();
const showNav = computed(() => {
    const name = route.name as string;
    return name === "mapa" || name === "lineas" || name === "linea-detalle" || name === "ruta" || name === "ruta-resultados" || name === "ruta-detalle" || name === "parada-detalle" || name === "favoritos" || name === "ajustes";
});

// Transición tipo app nativa: la pantalla se desliza según si navegamos hacia
// delante (empuja a la izquierda) o hacia atrás (vuelve desde la izquierda).
const direction = ref<"forward" | "back">("forward");
router.afterEach((to, from) => {
    const toDepth = (to.meta?.depth as number | undefined) ?? 0;
    const fromDepth = (from.meta?.depth as number | undefined) ?? 0;
    direction.value = toDepth >= fromDepth ? "forward" : "back";
});

// Precarga el componente de la ruta destino ANTES de que el RouterView lo
// renderice. Las vistas son lazy (chunks asíncronos); si el chunk no está
// resuelto cuando arranca el Transition con mode="out-in", la nueva página se
// puede quedar atascada en enter-from (opacity 0) → pantalla en blanco al
// volver atrás.
router.beforeEach(async (to) => {
    const record = to.matched.at(-1);
    const comp = record?.components?.default;
    if (comp && typeof comp === "function" && (comp as () => unknown).length === 0) {
        try {
            await (comp as () => unknown)();
        } catch {
            // si la carga falla, se deja que la navegación continúe
        }
    }
});
</script>

<template>
    <div class="bg-background-light text-slate-900 antialiased h-dvh w-full overflow-hidden flex flex-col font-display relative">
        <ConsentModal />
        <OfflineBanner />
        <RouterView v-slot="{ Component }">
            <Transition :name="direction === 'forward' ? 'slide-forward' : 'slide-back'" mode="out-in">
                <!-- Envoltorio con una única raíz: algunas vistas (p. ej. con
                     TimetableSheet/Modal) renderizan fragmentos que el Transition
                     no puede animar → pantalla en blanco al navegar. -->
                <div :key="route.fullPath" class="h-dvh">
                    <component :is="Component" />
                </div>
            </Transition>
        </RouterView>

        <BottomNav v-if="showNav" />
        <PwaInstallBanner />
        <PwaUpdatePrompt />
    </div>
</template>

<style scoped>
:deep(.slide-forward-enter-active),
:deep(.slide-forward-leave-active),
:deep(.slide-back-enter-active),
:deep(.slide-back-leave-active) {
    transition: transform 0.25s ease, opacity 0.25s ease;
    will-change: transform, opacity;
}
/* Navegación hacia delante: la nueva entra desde la derecha, la vieja sale a la izquierda */
:deep(.slide-forward-enter-from) {
    transform: translateX(100%);
    opacity: 0;
}
:deep(.slide-forward-leave-to) {
    transform: translateX(-25%);
    opacity: 0;
}
/* Navegación hacia atrás: la nueva entra desde la izquierda, la vieja sale a la derecha */
:deep(.slide-back-enter-from) {
    transform: translateX(-100%);
    opacity: 0;
}
:deep(.slide-back-leave-to) {
    transform: translateX(25%);
    opacity: 0;
}
</style>
