<script setup lang="ts">
import { api, type VehiclePos } from "../api";

const route = useRoute();
const code = route.params.code as string;
const vehicles = ref<VehiclePos[]>([]);
const stopName = ref("Parada " + code);

function timeAgo(iso: string): string {
    const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
}

function getLineColor(code: string | null): string {
    if (!code) return "#6B7280";
    const map: Record<string, string> = {
        A3336: "#E11D48", A3911: "#059669", A3517: "#2563EB",
        A3115: "#4F46E5", A3136: "#7C3AED", A3515: "#D97706",
        A3915: "#DC2626", A3512: "#0891B2", A0651: "#EA580C",
    };
    return map[code] ?? `hsl(${Math.abs(code.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % 360}, 55%, 50%)`;
}

onMounted(async () => {
    const [all, stop] = await Promise.all([
        api<VehiclePos[]>("/api/vehicles"),
        api<{ name: string }>(`/api/stops/${code}`),
    ]);
    if (all) vehicles.value = all.filter((v) => v.stopPointRef === code).slice(0, 10);
    if (stop) stopName.value = stop.name;
});
</script>

<template>
    <div class="flex flex-col min-h-screen bg-white">
        <div class="flex items-center bg-white/80 backdrop-blur-xl px-4 pt-12 pb-3 justify-between sticky top-0 z-20">
            <router-link to="/lineas" class="text-slate-900 flex size-10 shrink-0 items-center justify-center rounded-full active:bg-slate-100 transition-colors cursor-pointer">
                <span class="material-symbols-outlined text-[24px]">arrow_back_ios_new</span>
            </router-link>
            <div class="flex flex-col items-center flex-1 px-2">
                <span class="text-[10px] font-bold text-slate-500 uppercase tracking-[0.1em]">Parada {{ code }}</span>
                <h2 class="text-slate-900 text-lg font-extrabold leading-tight tracking-tight text-center truncate w-full">{{ stopName }}</h2>
            </div>
            <div class="flex size-10 items-center justify-center">
                <button class="flex items-center justify-center rounded-full size-10 text-rose-500 active:scale-95 transition-transform">
                    <span class="material-symbols-outlined text-[24px] icon-filled">favorite</span>
                </button>
            </div>
        </div>

        <div class="flex-1 overflow-y-auto no-scrollbar pb-32">
            <div class="px-5 pt-6 pb-2 flex justify-between items-end">
                <div>
                    <h1 class="text-slate-900 text-[22px] font-black leading-tight tracking-tight">Vehículos en ruta</h1>
                    <p class="text-slate-500 text-xs font-medium mt-1 flex items-center gap-1">
                        <span class="material-symbols-outlined text-[14px]">directions_bus</span>
                        {{ vehicles.length }} vehículo{{ vehicles.length !== 1 ? "s" : "" }}
                    </p>
                </div>
            </div>

            <div v-for="v in vehicles" :key="v.vehicleRef" class="mx-4 my-3 p-4 bg-white rounded-2xl border border-slate-100 shadow-[0_4px_12px_rgba(0,0,0,0.03)]">
                <div class="flex items-center justify-between mb-3">
                    <router-link :to="`/lineas/${v.lineCode}`" class="flex items-center gap-3 overflow-hidden">
                        <div class="flex h-11 px-2 shrink-0 items-center justify-center rounded-xl text-white font-black text-lg" :style="{ backgroundColor: getLineColor(v.lineCode) }">
                            {{ v.lineCode ?? "?" }}
                        </div>
                        <div class="flex flex-col truncate">
                            <span class="text-slate-900 text-base font-bold leading-tight truncate tracking-tight">Bus {{ v.vehicleRef }}</span>
                            <span class="text-slate-500 text-xs truncate">Hace {{ timeAgo(v.recordedAt) }}</span>
                        </div>
                    </router-link>
                    <div class="shrink-0 flex items-center text-primary">
                        <span class="material-symbols-outlined text-[20px]">rss_feed</span>
                    </div>
                </div>
                <div class="flex items-center justify-between pt-2 border-t border-slate-50">
                    <div class="flex flex-col">
                        <span class="text-primary text-xl font-black tracking-tight">{{ timeAgo(v.recordedAt) }}</span>
                        <span class="text-[10px] font-bold uppercase text-primary/70">Tiempo real</span>
                    </div>
                    <div class="text-right">
                        <span class="text-[10px] font-bold text-slate-500 uppercase block mb-0.5">Línea</span>
                        <span class="text-sm font-medium text-slate-900">{{ v.lineCode ?? "?" }}</span>
                    </div>
                </div>
            </div>

            <div v-if="vehicles.length === 0" class="mx-4 my-6 p-8 bg-slate-50 rounded-2xl border border-dashed border-slate-200 flex flex-col items-center text-center">
                <span class="material-symbols-outlined text-slate-300 text-4xl mb-3">search</span>
                <p class="text-slate-500 font-medium">No hay vehículos cerca de esta parada</p>
                <router-link to="/lineas" class="mt-4 text-sm font-semibold text-primary">Explorar líneas</router-link>
            </div>

            <div class="h-20"></div>
        </div>
    </div>
</template>
