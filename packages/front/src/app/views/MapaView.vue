<script setup lang="ts">
import { api, type VehiclePos, type Line } from "../api";

const vehicles = ref<VehiclePos[]>([]);
const linesMap = ref<Record<string, string>>({});

const lineColors: Record<string, string> = {
    A3336: "#E11D48", A3911: "#059669", A3517: "#2563EB",
    A3115: "#4F46E5", A3136: "#7C3AED", A3515: "#D97706",
    A3915: "#DC2626", A3512: "#0891B2", A0651: "#EA580C",
};

function getLineColor(code: string | null): string {
    if (!code) return "#6B7280";
    return lineColors[code] ?? `hsl(${Math.abs(code.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % 360}, 55%, 50%)`;
}

function timeAgo(iso: string): string {
    const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
}

onMounted(async () => {
    const [v, l] = await Promise.all([
        api<VehiclePos[]>("/api/vehicles"),
        api<Line[]>("/api/lines"),
    ]);
    if (v) vehicles.value = v.slice(0, 20);
    if (l) {
        for (const line of l) linesMap.value[line.code] = line.description;
    }
});
</script>

<template>
    <div class="absolute inset-0 z-0 map-background w-full h-full">
        <svg class="absolute w-full h-full pointer-events-none opacity-100" xmlns="http://www.w3.org/2000/svg">
            <path d="M-10,200 Q150,220 300,150 T600,100" fill="none" stroke="#ffffff" stroke-width="16" />
            <path class="opacity-30" d="M-10,200 Q150,220 300,150 T600,100" fill="none" stroke="#e5e7eb" stroke-width="18" />
            <path d="M100,0 L120,400" fill="none" stroke="#ffffff" stroke-width="14" />
            <path class="opacity-30" d="M100,0 L120,400" fill="none" stroke="#e5e7eb" stroke-width="16" />
            <path d="M280,300 L400,600" fill="none" stroke="#ffffff" stroke-width="12" />
            <path class="opacity-30" d="M280,300 L400,600" fill="none" stroke="#e5e7eb" stroke-width="14" />
        </svg>

        <div class="absolute top-[45%] left-[42%] flex items-center justify-center size-14 -translate-x-1/2 -translate-y-1/2 z-10">
            <div class="absolute inset-0 rounded-full bg-primary/20 user-location-ring"></div>
            <div class="relative size-4 bg-primary border-2 border-white rounded-full shadow-[0_2px_8px_rgba(19,127,236,0.4)] user-location-dot"></div>
        </div>

        <div class="absolute top-14 right-4 flex flex-col gap-3 z-20">
            <button class="size-10 bg-white/95 backdrop-blur-md rounded-xl flex items-center justify-center text-gray-700 shadow-lg border border-gray-100 active:scale-95 transition-transform">
                <span class="material-symbols-outlined text-xl">layers</span>
            </button>
            <button class="size-10 bg-white/95 backdrop-blur-md rounded-xl flex items-center justify-center text-gray-700 shadow-lg border border-gray-100 active:scale-95 transition-transform">
                <span class="material-symbols-outlined text-xl">compass_calibration</span>
            </button>
        </div>

        <button class="absolute bottom-[48%] right-4 size-12 bg-white text-primary rounded-full shadow-xl flex items-center justify-center z-20 active:scale-95 transition-transform border border-gray-50">
            <span class="material-symbols-outlined text-2xl font-bold">my_location</span>
        </button>
    </div>

    <BottomSheet>
        <div class="px-5 pt-2 pb-4">
            <div class="relative group">
                <div class="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none text-gray-400">
                    <span class="material-symbols-outlined text-[22px]">search</span>
                </div>
                <input class="block w-full p-3.5 pl-11 text-base text-gray-900 border border-transparent rounded-2xl bg-gray-100/80 focus:ring-primary focus:bg-white focus:border-gray-200 transition-all placeholder-gray-500" placeholder="¿A dónde vas?" type="text" />
            </div>
        </div>

        <div class="flex-1 overflow-y-auto no-scrollbar pb-8 bg-white">
            <div class="px-5 pt-2 pb-3 flex justify-between items-center">
                <h2 class="text-xl font-bold text-gray-900">Vehículos cerca ({{ vehicles.length }})</h2>
                <router-link to="/lineas" class="text-sm text-primary font-semibold">Ver líneas</router-link>
            </div>

            <div class="flex flex-col gap-3 px-4">
                <router-link v-for="v in vehicles" :key="v.vehicleRef" :to="`/lineas/${v.lineCode}`" class="bg-white p-4 rounded-2xl shadow-sm border border-gray-50 flex items-center justify-between group active:bg-gray-50 transition-colors cursor-pointer">
                    <div class="flex items-center gap-4 overflow-hidden">
                        <div class="flex-shrink-0 size-11 rounded-full flex items-center justify-center font-bold text-base shadow-sm text-white" :style="{ backgroundColor: getLineColor(v.lineCode), boxShadow: `0 0 0 4px ${getLineColor(v.lineCode)}20` }">
                            {{ v.lineCode ?? "?" }}
                        </div>
                        <div class="flex flex-col min-w-0">
                            <h3 class="font-bold text-gray-900 truncate text-base">{{ linesMap[v.lineCode ?? ""]?.split(" - ")[0] ?? `Bus ${v.vehicleRef}` }}</h3>
                            <p class="text-sm text-gray-500 truncate mt-0.5">Vehículo #{{ v.vehicleRef }}</p>
                        </div>
                    </div>
                    <div class="flex flex-col items-end flex-shrink-0 pl-2">
                        <span class="text-xl font-bold text-green-600 leading-none">{{ timeAgo(v.recordedAt) }}</span>
                        <span class="text-[10px] text-gray-500 mt-1 font-bold bg-gray-100 px-2 py-0.5 rounded uppercase tracking-wider">Live</span>
                    </div>
                </router-link>

                <div v-if="vehicles.length === 0" class="flex flex-col items-center py-16 text-gray-400">
                    <span class="material-symbols-outlined text-5xl mb-3">directions_bus_off</span>
                    <p class="text-base font-medium text-gray-500">Esperando datos en vivo...</p>
                </div>
            </div>

            <div class="h-24 w-full"></div>
        </div>
    </BottomSheet>
</template>
