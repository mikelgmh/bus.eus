<script setup lang="ts">
import OdometerNumber from "../../components/ui/OdometerNumber.vue";
import Skeleton from "boneyard-js/vue";
import { getLineColor } from "../../lib/line-colors";
import { trackEvent } from "../../lib/umami";
import AnimatedWaveIcon from "../../components/ui/AnimatedWaveIcon.vue";
import { ChevronRight } from "lucide-vue-next";
import { useI18n } from "vue-i18n";

const { t } = useI18n();

export type NearbyLineEntry = {
    direction: string;
    destination: string;
    stop: { code: string; name: string; distance: number; latitude: number; longitude: number; company?: string };
    times: Array<{ minutes: number[]; destiny: string; line: string }> | null;
    timesLoading: boolean;
};

const props = withDefaults(defineProps<{
    line: string;
    displayCode: string;
    lineName: string;
    entries: NearbyLineEntry[];
    showStopInfo?: boolean;
    showScheduleFooter?: boolean;
}>(), { showStopInfo: true, showScheduleFooter: false });

const router = useRouter();

const emit = defineEmits<{
    focusStop: [lat: number, lon: number, name: string];
    showTimetable: [payload: { line: string; displayCode: string; lineName: string; stopCode: string; stopName: string; company?: string; destination: string }];
}>();

const page = ref(0);
const dragX = ref(0);
const startX = ref<number | null>(null);
const widthRef = ref(0);
const wasDragged = ref(false);
const containerRef = ref<HTMLDivElement | null>(null);

function onDown(e: PointerEvent) {
    if (props.entries.length <= 1) return;
    startX.value = e.clientX;
    wasDragged.value = false;
    widthRef.value = containerRef.value?.offsetWidth ?? 1;
    (e.target as Element).setPointerCapture?.(e.pointerId);
}

function onMove(e: PointerEvent) {
    if (startX.value === null) return;
    const dx = e.clientX - startX.value;
    if (Math.abs(dx) > 5) wasDragged.value = true;
    const min = page.value === 1 ? -widthRef.value * 0.4 : -widthRef.value;
    const max = page.value === 0 ? widthRef.value * 0.4 : widthRef.value;
    dragX.value = Math.max(min, Math.min(max, dx));
}

function onUp() {
    if (startX.value === null) return;
    const threshold = widthRef.value * 0.2;
    let next = page.value;
    if (dragX.value < -threshold && page.value === 0) next = 1;
    else if (dragX.value > threshold && page.value === 1) next = 0;
    if (next !== page.value) {
        const entry = props.entries[next];
        if (entry) {
            emit("focusStop", entry.stop.latitude, entry.stop.longitude, entry.stop.name);
            trackEvent("swipe_card_direction", { line: props.line, from: next === 1 ? "ida" : "vuelta", destination: entry.destination });
        }
    }
    page.value = next;
    dragX.value = 0;
    startX.value = null;
}

function onClick(code: string) {
    if (wasDragged.value) return;
    trackEvent("card_click_stop", { line: props.line, stop: code });
    router.push("/paradas/" + code);
}

function emitTimetable() {
    const entry = props.entries[page.value];
    if (!entry) return;
    trackEvent("open_timetable", { line: props.line, stop: entry.stop.code });
    emit("showTimetable", {
        line: props.line,
        displayCode: props.displayCode,
        lineName: props.lineName,
        stopCode: entry.stop.code,
        stopName: entry.stop.name,
        company: entry.stop.company,
        destination: entry.destination,
    });
}

const translate = computed(() => {
    return `calc(${-page.value * 100}% + ${dragX.value}px)`;
});

const isDragging = computed(() => startX.value !== null);

function fmtMin(minutes: number): string {
    if (minutes > 70) {
        const h = Math.floor(minutes / 60);
        const m = minutes % 60;
        return `${h}h ${m}min`;
    }
    return `${minutes} min`;
}
</script>

<template>
    <article class="relative rounded-2xl overflow-hidden shadow-sm active:scale-[0.99] transition-transform cursor-pointer select-none" :style="{ backgroundColor: getLineColor(line) }">
        <div ref="containerRef" class="relative overflow-hidden touch-pan-y">
            <div
                class="flex"
                :style="{
                    transform: `translateX(${translate})`,
                    transitionDuration: isDragging ? '0ms' : '300ms',
                }"
                @pointerdown="onDown"
                @pointermove="onMove"
                @pointerup="onUp"
                @pointercancel="onUp"
            >
                <div v-for="entry in entries" :key="entry.direction" class="w-full flex-shrink-0" @click="onClick(entry.stop.code)">
                    <div class="px-4 py-3 pb-5 flex items-center justify-between gap-3">
                        <div class="min-w-0 flex-1">
                            <div class="text-white font-black text-[26px] leading-none tracking-tight">{{ displayCode }}</div>
                            <div class="flex items-center gap-1 mt-1 text-white/85 text-sm overflow-hidden">
                                <span class="material-symbols-outlined text-[16px] shrink-0">arrow_forward</span>
                                <span class="truncate font-semibold">{{ entry.destination }}</span>
                            </div>
                            <div v-if="showStopInfo" class="text-white/65 text-xs mt-0.5 truncate">
                                {{ entry.stop.name }} · {{ entry.stop.distance < 1 ? Math.round(entry.stop.distance * 1000) + 'm' : entry.stop.distance.toFixed(1) + 'km' }} · {{ entry.stop.company?.charAt(0).toUpperCase() + entry.stop.company?.slice(1) }}
                            </div>
                        </div>

                        <div class="flex-shrink-0 text-center min-w-[52px]">
                            <Skeleton :name="'mapa-card-times-' + line" :loading="entry.timesLoading" transition animate="pulse" color="rgba(255,255,255,0.15)" dark-color="rgba(255,255,255,0.15)">
                                <div v-if="entry.times?.length" class="text-white flex flex-col items-center">
                                    <div class="flex items-baseline gap-1">
                                        <template v-if="entry.times[0].minutes[0] > 70">
                                            <div class="text-xl font-black leading-none whitespace-nowrap">{{ fmtMin(entry.times[0].minutes[0]) }}</div>
                                        </template>
                                        <template v-else>
                                            <div class="odometer-container flex relative pr-1.5">
                                                <div class="text-2xl font-black leading-none">
                                                    <OdometerNumber :value="entry.times[0].minutes[0]" :duration="600" />
                                                </div>
<div class="absolute -top-1 right-0 text-white flex items-center justify-center pointer-events-none" style="transform:rotate(45deg)">
    <AnimatedWaveIcon size="12" stroke-width="3.5" color="white" />
</div>
                                            </div>
                                            <template v-if="entry.times[0].minutes[1] > 0">
                                                <span class="text-white/50 text-xs font-bold">,</span>
                                                <div class="text-sm font-bold leading-none">
                                                    <OdometerNumber :value="entry.times[0].minutes[1]" :duration="600" />
                                                </div>
                                            </template>
                                        </template>
                                    </div>
                                    <div class="text-[10px] text-white/70 font-semibold leading-tight">{{ t('common.minutes') }}</div>
                                </div>
                                <div v-else class="text-white/50 text-xs">--</div>
                                <template #fallback>
                                    <div class="flex flex-col items-center animate-pulse">
                                        <div class="flex items-baseline gap-1">
                                            <div class="h-7 w-10 rounded bg-white/30"></div>
                                            <div class="h-4 w-6 rounded bg-white/20"></div>
                                        </div>
                                        <div class="h-3 w-10 rounded bg-white/20 mt-1"></div>
                                    </div>
                                </template>
                            </Skeleton>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <!-- Dots -->
        <div v-if="entries.length > 1" class="absolute bottom-1.5 left-0 right-0 flex justify-center gap-1.5 pointer-events-none">
            <span v-for="(_, i) in entries" :key="i" class="h-1.5 w-1.5 rounded-full transition-colors" :class="i === page ? 'bg-white' : 'bg-white/40'" />
        </div>

        <!-- All times footer -->
        <button
            v-if="showScheduleFooter"
            type="button"
            class="w-full flex items-center justify-between gap-2 px-4 py-2 bg-black/15 text-white/90 hover:bg-black/20 active:bg-black/25 transition-colors cursor-pointer"
            @click.stop="emitTimetable"
        >
            <span class="text-[11px] font-bold uppercase tracking-wide">{{ t('common.viewAllSchedules') }}</span>
            <ChevronRight class="h-4 w-4" />
        </button>
    </article>
</template>