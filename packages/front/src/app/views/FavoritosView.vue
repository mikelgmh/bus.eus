<script setup lang="ts">
import { getAllFavoriteStops, removeFavoriteStop, getAllFavoriteLines, removeFavoriteLine, type FavoriteStop, type FavoriteLine } from "../favorites";
import { api } from "../api";

const favoriteStops = ref<FavoriteStop[]>([]);
const favoriteLines = ref<FavoriteLine[]>([]);
const activeTab = ref<"stops" | "lines">("stops");

async function loadFavorites() {
    const [stops, lines] = await Promise.all([getAllFavoriteStops(), getAllFavoriteLines()]);
    await Promise.all(stops.map(async (s) => {
        const apiLines = await api<string[]>(`/api/stops/${s.code}/lines`);
        if (apiLines && apiLines.length > 0) s.lines = apiLines;
    }));
    favoriteStops.value = stops;
    favoriteLines.value = lines;
}

function removeStop(code: string) {
    removeFavoriteStop(code);
    favoriteStops.value = favoriteStops.value.filter((s) => s.code !== code);
}

function removeLine(code: string) {
    removeFavoriteLine(code);
    favoriteLines.value = favoriteLines.value.filter((l) => l.code !== code);
}

onMounted(loadFavorites);
</script>

<template>
    <div class="bg-background text-on-background h-dvh overflow-hidden flex flex-col">
        <header class="shrink-0 w-full z-50 bg-surface/95 backdrop-blur-md shadow-sm">
            <div class="flex items-center justify-between px-6 h-16 w-full">
                <router-link to="/" class="w-10 h-10 flex items-center justify-center text-primary hover:bg-surface-container-high/50 transition-colors rounded-full active:scale-95">
                    <span class="material-symbols-outlined">directions_bus</span>
                </router-link>
                <h1 class="font-black text-[22px] text-primary tracking-tight">Bus.eus</h1>
                <button class="w-10 h-10 flex items-center justify-center text-primary hover:bg-surface-container-high/50 transition-colors rounded-full active:scale-95">
                    <span class="material-symbols-outlined">search</span>
                </button>
            </div>
        </header>

        <div class="flex-1 overflow-y-auto pb-24 px-4">
        <main class="w-full flex flex-col gap-4 mt-4">
            <div class="py-2">
                <h2 class="text-[18px] font-black text-slate-900">Favoritos</h2>
            </div>

            <div class="flex p-1 bg-slate-200 rounded-lg w-full mb-2">
                <button @click="activeTab = 'stops'" :class="['flex-1 py-2 text-center rounded-md font-bold text-sm transition-all', activeTab === 'stops' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500']">Paradas</button>
                <button @click="activeTab = 'lines'" :class="['flex-1 py-2 text-center rounded-md font-bold text-sm transition-all', activeTab === 'lines' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500']">Líneas</button>
            </div>

            <div v-if="activeTab === 'stops'" class="flex flex-col gap-3">
                <div v-for="s in favoriteStops" :key="s.code" class="bg-white rounded-xl p-4 shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 flex flex-col gap-3">
                    <div class="flex justify-between items-start">
                        <router-link :to="`/paradas/${s.code}`" class="flex-1">
                            <h3 class="font-bold text-base text-slate-900 mb-1">{{ s.name }} ({{ s.code }})</h3>
                            <p class="text-sm text-slate-500 flex items-center gap-1">
                                <span class="material-symbols-outlined text-[16px]">location_on</span>
                                {{ s.lines.length }} líneas
                            </p>
                        </router-link>
                        <button @click="removeStop(s.code)" class="text-red-500 active:scale-95 transition-transform">
                            <span class="material-symbols-outlined" style="font-variation-settings:'FILL'1">favorite</span>
                        </button>
                    </div>
                    <div class="flex gap-2 flex-wrap mt-2">
                        <router-link v-for="line in s.lines" :key="line" :to="`/lineas/${line}`" class="bg-primary text-white font-black text-lg px-3 py-1 rounded-md">{{ line }}</router-link>
                    </div>
                </div>

                <div v-if="favoriteStops.length === 0" class="flex flex-col items-center py-20 text-slate-400">
                    <span class="material-symbols-outlined text-5xl mb-3">favorite</span>
                    <p class="text-base font-medium">No hay paradas favoritas</p>
                    <p class="text-sm mt-1">Añade paradas desde el detalle de línea</p>
                </div>
            </div>

            <div v-if="activeTab === 'lines'" class="flex flex-col gap-3">
                <div v-for="l in favoriteLines" :key="l.code" class="bg-white rounded-xl p-4 shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 flex items-center justify-between">
                    <router-link :to="`/lineas/${l.code}`" class="flex-1">
                        <div class="flex items-center gap-3">
                            <div class="bg-primary text-white font-black text-lg px-3 py-1 rounded-lg">{{ l.code }}</div>
                            <div>
                                <h3 class="font-bold text-base text-slate-900">{{ l.name }}</h3>
                                <p class="text-xs text-slate-500 mt-0.5">Línea favorita</p>
                            </div>
                        </div>
                    </router-link>
                    <button @click="removeLine(l.code)" class="text-red-500 active:scale-95 transition-transform ml-3">
                        <span class="material-symbols-outlined" style="font-variation-settings:'FILL'1">favorite</span>
                    </button>
                </div>

                <div v-if="favoriteLines.length === 0" class="flex flex-col items-center py-20 text-slate-400">
                    <span class="material-symbols-outlined text-5xl mb-3">route</span>
                    <p class="text-base font-medium">No hay líneas favoritas</p>
                    <p class="text-sm mt-1">Añade líneas desde el detalle de línea</p>
                </div>
            </div>
        </main>
        </div>
    </div>
</template>
