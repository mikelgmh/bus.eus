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
        component: () => import("../app/views/MapaView.vue"),
    },
    {
        path: "/lineas",
        name: "lineas",
        component: () => import("../app/views/LineasView.vue"),
    },
    {
        path: "/planificador",
        redirect: "/ruta",
    },
    {
        path: "/ruta",
        name: "ruta",
        component: () => import("../app/views/ruta/PlanRutaView.vue"),
    },
    {
        path: "/ruta/resultados",
        name: "ruta-resultados",
        component: () => import("../app/views/ruta/RutasView.vue"),
    },
    {
        path: "/ruta/detalle/:idx",
        name: "ruta-detalle",
        component: () => import("../app/views/ruta/RutaDetalleView.vue"),
    },
    {
        path: "/lineas/:code",
        name: "linea-detalle",
        component: () => import("../app/views/LineaDetalleView.vue"),
    },
    {
        path: "/paradas/:code",
        name: "parada-detalle",
        component: () => import("../app/views/ParadaDetalleView.vue"),
    },
    {
        path: "/favoritos",
        name: "favoritos",
        component: () => import("../app/views/FavoritosView.vue"),
    },
    {
        path: "/ajustes",
        name: "ajustes",
        component: () => import("../app/views/AjustesView.vue"),
    },
    {
        path: "/admin/login",
        name: "admin-login",
        component: () => import("../app/views/admin/LoginView.vue"),
    },
    {
        path: "/admin",
        component: () => import("../app/views/admin/AdminLayout.vue"),
        children: [
            { path: "", name: "admin-dashboard", component: () => import("../app/views/admin/DashboardView.vue") },
            { path: "sync", name: "admin-sync", component: () => import("../app/views/admin/SyncView.vue") },
            { path: "lines", name: "admin-lines", component: () => import("../app/views/admin/LinesView.vue") },
            { path: "stops", name: "admin-stops", component: () => import("../app/views/admin/StopsView.vue") },
            { path: "providers", name: "admin-providers", component: () => import("../app/views/admin/ProvidersView.vue") },
            { path: "logs", name: "admin-logs", component: () => import("../app/views/admin/LogsView.vue") },
            { path: "avisos", name: "admin-avisos", component: () => import("../app/views/admin/NoticesView.vue") },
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
</script>

<template>
    <div class="bg-background-light text-slate-900 antialiased h-dvh w-full overflow-hidden flex flex-col font-display relative">
        <ConsentModal />
        <OfflineBanner />
        <RouterView />

        <BottomNav v-if="showNav" />
        <PwaInstallBanner />
        <PwaUpdatePrompt />
    </div>
</template>
