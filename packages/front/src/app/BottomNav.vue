<script setup lang="ts">
import { computed, watch } from "vue";
import { useRoute } from "vue-router";
import { trackEvent } from "../lib/umami";

const route = useRoute();
const activePage = computed(() => {
    const name = route.name as string;
    if (name === "mapa") return "mapa";
    if (name === "lineas" || name === "linea-detalle") return "lineas";
    if (name === "favoritos") return "favoritos";
    if (name === "ajustes") return "ajustes";
    return "";
});

watch(activePage, (page) => {
    if (page) trackEvent("nav_tab", { page });
}, { immediate: true });

const items = [
    { to: "/", label: "Mapa", icon: "map", page: "mapa" as const },
    { to: "/lineas", label: "Líneas", icon: "directions_bus", page: "lineas" as const },
    { to: "/favoritos", label: "Favoritos", icon: "favorite", page: "favoritos" as const },
    { to: "/ajustes", label: "Ajustes", icon: "settings", page: "ajustes" as const },
];
</script>

<template>
    <nav
        class="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/70"
        style="padding-bottom: env(safe-area-inset-bottom)"
    >
        <ul class="grid grid-cols-4">
            <li v-for="item in items" :key="item.to">
                <router-link
                    :to="item.to"
                    :class="['group flex flex-col items-center justify-center gap-0.5 py-2.5 text-slate-500 transition-colors', activePage === item.page ? 'text-primary' : 'hover:text-slate-700']"
                >
                    <span
                        :class="['h-9 w-14 grid place-items-center rounded-full transition-colors', activePage === item.page ? 'bg-primary/10' : '']"
                    >
                        <span :class="['material-symbols-outlined', activePage === item.page ? 'icon-filled' : '', 'text-[22px]']">{{ item.icon }}</span>
                    </span>
                    <span class="text-[11px] font-semibold tracking-tight">{{ item.label }}</span>
                </router-link>
            </li>
        </ul>
    </nav>
</template>
