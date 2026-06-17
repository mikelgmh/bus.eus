<script setup lang="ts">
import { getCurrentInstance } from "vue";
import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";
import { createPinia } from "pinia";
import BottomNav from "../app/BottomNav.vue";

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
    return name === "mapa" || name === "lineas" || name === "favoritos";
});
</script>

<template>
    <div class="bg-background-light text-slate-900 antialiased h-dvh w-full overflow-hidden flex flex-col font-display relative">
        <RouterView />

        <BottomNav v-if="showNav" />
    </div>
</template>
