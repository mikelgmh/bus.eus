<script setup lang="ts">
const route = useRoute();
const activePage = computed(() => {
    const name = route.name as string;
    if (name === "mapa") return "mapa";
    if (name === "lineas" || name === "linea-detalle") return "lineas";
    if (name === "favoritos") return "favoritos";
    return "mapa";
});

function isActive(page: string) {
    return activePage.value === page;
}
</script>

<template>
    <div class="fixed bottom-0 left-0 w-full bg-white/95 backdrop-blur-xl border-t border-slate-100 pb-8 pt-3 px-8 flex justify-between items-center z-30">
        <router-link to="/" class="flex flex-col items-center gap-1 cursor-pointer active:text-primary">
            <span :class="['material-symbols-outlined text-[26px]', isActive('mapa') ? 'icon-filled text-primary' : 'text-slate-400']">map</span>
            <span :class="['text-[10px] font-bold uppercase tracking-tight', isActive('mapa') ? 'text-primary' : 'text-slate-400']">Mapa</span>
        </router-link>
        <router-link to="/lineas" class="flex flex-col items-center gap-1 cursor-pointer active:text-primary">
            <span :class="['material-symbols-outlined text-[26px]', isActive('lineas') ? 'icon-filled text-primary' : 'text-slate-400']">directions_bus</span>
            <span :class="['text-[10px] font-bold uppercase tracking-tight', isActive('lineas') ? 'text-primary' : 'text-slate-400']">Líneas</span>
        </router-link>
        <router-link to="/favoritos" class="flex flex-col items-center gap-1 cursor-pointer active:text-primary">
            <span :class="['material-symbols-outlined text-[26px]', isActive('favoritos') ? 'icon-filled text-primary' : 'text-slate-400']">favorite</span>
            <span :class="['text-[10px] font-bold uppercase tracking-tight', isActive('favoritos') ? 'text-primary' : 'text-slate-400']">Favoritos</span>
        </router-link>
    </div>
</template>
