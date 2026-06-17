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
    <div class="fixed bottom-0 left-0 right-0 z-40 border-t border-gray-100 bg-white/80 backdrop-blur-lg px-6 pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex justify-between items-center text-[10px] font-bold uppercase tracking-widest">
        <router-link to="/" class="flex flex-col items-center gap-1 cursor-pointer group">
            <span :class="['material-symbols-outlined text-2xl', isActive('mapa') ? 'icon-filled text-primary' : 'text-gray-400 group-hover:text-gray-600']">map</span>
            <span :class="isActive('mapa') ? 'text-primary' : 'text-gray-400 group-hover:text-gray-600'">Mapa</span>
        </router-link>
        <router-link to="/lineas" class="flex flex-col items-center gap-1 cursor-pointer group">
            <span :class="['material-symbols-outlined text-2xl', isActive('lineas') ? 'icon-filled text-primary' : 'text-gray-400 group-hover:text-gray-600']">directions_bus</span>
            <span :class="isActive('lineas') ? 'text-primary' : 'text-gray-400 group-hover:text-gray-600'">Líneas</span>
        </router-link>
        <router-link to="/favoritos" class="flex flex-col items-center gap-1 cursor-pointer group">
            <span :class="['material-symbols-outlined text-2xl', isActive('favoritos') ? 'icon-filled text-red-500' : 'text-gray-400 group-hover:text-gray-600']">favorite</span>
            <span :class="isActive('favoritos') ? 'text-red-500' : 'text-gray-400 group-hover:text-gray-600'">Favoritos</span>
        </router-link>
        <router-link to="/" class="flex flex-col items-center gap-1 cursor-pointer group">
            <span :class="['material-symbols-outlined text-2xl', 'text-gray-400 group-hover:text-gray-600']">person</span>
            <span class="text-gray-400 group-hover:text-gray-600">Perfil</span>
        </router-link>
    </div>
</template>
