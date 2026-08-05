<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from "vue";
import { useI18n } from "vue-i18n";
import { X, CalendarDays, Clock, ChevronRight, ChevronDown } from "lucide-vue-next";
import { API_URL, withLang } from "../../lib/api-url";
import { getLineColor } from "../../lib/line-colors";

type DayType = "laborables" | "sabado" | "domingo";

const props = defineProps<{
    open: boolean;
    stopCode: string;
    stopName: string;
    line: string;
    displayCode: string;
    lineName?: string;
    company?: string;
    destination?: string;
}>();

const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();

const dayTabs = computed<Array<{ key: DayType; label: string }>>(() => [
    { key: "laborables", label: t("timetable.laborables") },
    { key: "sabado", label: t("timetable.sabado") },
    { key: "domingo", label: t("timetable.domingo") },
]);

const activeDay = ref<DayType>("laborables");
const loading = ref(false);
const supported = ref(true);
const gridRef = ref<HTMLElement | null>(null);
const canScrollMore = ref(false);

function updateScrollHint() {
    const el = gridRef.value;
    canScrollMore.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight > 8;
}
const times = ref<Record<DayType, number[]> | null>(null);
const nowSecs = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;

const lineColor = computed(() => getLineColor(props.line));

const dayTimes = computed<number[]>(() => times.value?.[activeDay.value] ?? []);

const upcoming = computed(() => dayTimes.value.filter((t) => t >= nowSecs.value));
const passed = computed(() => dayTimes.value.filter((t) => t < nowSecs.value));
const totalCount = computed(() => dayTimes.value.length);
const upcomingCount = computed(() => upcoming.value.length);
const passedCount = computed(() => passed.value.length);
const nextTime = computed<number | null>(() => upcoming.value[0] ?? null);
const avgGapMin = computed<number>(() => {
    if (dayTimes.value.length < 2) return 0;
    let total = 0;
    for (let i = 1; i < dayTimes.value.length; i++) total += dayTimes.value[i] - dayTimes.value[i - 1];
    return Math.round((total / (dayTimes.value.length - 1)) / 60);
});

const progressPct = computed(() => {
    if (!totalCount.value) return 0;
    return Math.round((passedCount.value / totalCount.value) * 100);
});

function fmt(secs: number): string {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function currentDayType(): DayType {
    const d = new Date().getDay();
    if (d === 0) return "domingo";
    if (d === 6) return "sabado";
    return "laborables";
}

function updateNow() {
    const d = new Date();
    nowSecs.value = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
}

async function load() {
    if (!props.open) return;
    loading.value = true;
    supported.value = true;
    try {
        const res = await fetch(withLang(`${API_URL}/api/stops/${props.stopCode}/timetable?line=${encodeURIComponent(props.line)}`));
        const json = await res.json();
        if (json?.supported && json?.data) {
            times.value = json.data;
        } else {
            supported.value = false;
            times.value = null;
        }
    } catch {
        supported.value = false;
        times.value = null;
    } finally {
        loading.value = false;
        await nextTick();
        updateScrollHint();
    }
}

watch(
    () => props.open,
    (o) => {
        if (o) {
            activeDay.value = currentDayType();
            updateNow();
            load();
            timer = setInterval(updateNow, 30000);
        } else {
            canScrollMore.value = false;
            if (timer) { clearInterval(timer); timer = null; }
        }
    },
);

watch([activeDay, times], () => {
    if (gridRef.value) gridRef.value.scrollTop = 0;
    nextTick(() => updateScrollHint());
});

onMounted(() => {
    if (props.open) {
        activeDay.value = currentDayType();
        updateNow();
        load();
        timer = setInterval(updateNow, 30000);
    }
});

onUnmounted(() => {
    if (timer) clearInterval(timer);
});
</script>

<template>
    <Teleport to="body">
        <Transition name="timetable">
            <div v-if="open" class="fixed inset-0 z-50 flex items-end justify-center lg:items-center">
                <button :aria-label="t('timetable.closeLabel')" class="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]" @click="emit('close')" />
                <div
                    role="dialog"
                    aria-modal="true"
                    :aria-label="t('timetable.closeTimetable')"
                    class="relative w-full lg:max-w-lg max-h-[88vh] flex flex-col rounded-t-3xl lg:rounded-3xl bg-white shadow-[0_-12px_40px_-12px_rgba(15,23,42,0.35)] overflow-hidden"
                >
                    <!-- Header -->
                    <div class="shrink-0 px-4 pt-3 pb-4 text-white" :style="{ background: `linear-gradient(160deg, ${lineColor} 0%, color-mix(in oklab, ${lineColor} 78%, rgb(11,18,32)) 100%)` }">
                        <div class="flex justify-center pb-2 lg:hidden">
                            <span class="h-1.5 w-10 rounded-full bg-white/40"></span>
                        </div>
                        <div class="flex items-start gap-3">
                            <div class="shrink-0 px-2.5 py-1.5 rounded-xl bg-white/20 backdrop-blur font-black text-base">{{ displayCode }}</div>
                            <div class="min-w-0 flex-1">
                                <p class="text-sm font-bold leading-tight truncate">{{ stopName }}</p>
                                <p class="mt-0.5 text-[11px] font-medium text-white/75 truncate">{{ company || "—" }}</p>
                            </div>
                            <button :aria-label="t('timetable.closeTimetable')" class="shrink-0 h-8 w-8 grid place-items-center rounded-full bg-white/15 hover:bg-white/25 transition-colors cursor-pointer" @click="emit('close')">
                                <X class="h-4 w-4" />
                            </button>
                        </div>
                        <button v-if="destination" class="mt-3 w-full flex items-center gap-2 rounded-xl bg-white/15 px-3 py-2 text-left cursor-pointer">
                            <span class="material-symbols-outlined text-[16px] text-white/80 shrink-0">arrow_forward</span>
                            <span class="text-xs font-bold truncate flex-1">{{ t('timetable.towards', { destination }) }}</span>
                        </button>
                    </div>

                    <div v-if="loading" class="flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-8 text-center text-sm text-slate-400">
                        {{ t('timetable.loading') }}
                    </div>
                    <div v-else-if="!supported || !times" class="flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-8 text-center">
                        <p class="text-sm font-semibold text-slate-700">{{ t('timetable.notAvailable') }}</p>
                        <p class="mt-1 text-xs text-slate-500 leading-relaxed">{{ t('timetable.notAvailableDesc') }}</p>
                    </div>
                    <template v-else>
                        <!-- Day tabs + stats -->
                        <div class="shrink-0 px-4 pt-3 bg-white">
                            <div class="bg-slate-100 p-1 rounded-xl flex">
                                <button
                                    v-for="tab in dayTabs"
                                    :key="tab.key"
                                    @click="activeDay = tab.key"
                                    class="flex-1 rounded-lg py-2 text-[11px] font-bold transition-all truncate px-1 cursor-pointer"
                                    :class="activeDay === tab.key ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'"
                                >
                                    {{ tab.label }}
                                </button>
                            </div>
                            <div class="mt-3 flex items-center gap-2 flex-wrap text-[11px] font-semibold">
                                <span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-primary/10 text-primary">
                                    <CalendarDays class="h-3 w-3" /> {{ t('timetable.departures', { count: totalCount }) }}
                                </span>
                                <span v-if="avgGapMin > 0" class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-slate-600">
                                    <Clock class="h-3 w-3" /> {{ t('timetable.every', { count: avgGapMin }) }}
                                </span>
                                <span v-if="nextTime" class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 text-white">
                                    {{ t('timetable.next', { time: fmt(nextTime) }) }}
                                </span>
                            </div>
                            <div class="mt-3">
                                <div class="relative h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                    <div class="absolute inset-y-0 left-0 rounded-full transition-[width] duration-700" :style="{ width: progressPct + '%', backgroundColor: lineColor, opacity: 0.45 }"></div>
                                </div>
                                <div class="mt-1.5 flex justify-between text-[10px] font-semibold text-slate-400">
                                    <span>{{ t('timetable.passed', { count: passedCount }) }}</span>
                                    <span class="text-slate-900">{{ t('timetable.upcoming', { count: upcomingCount }) }}</span>
                                </div>
                            </div>
                        </div>

                        <!-- Time grid -->
                        <div ref="gridRef" class="flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-4" @scroll="updateScrollHint">
                            <div class="space-y-3">
                                <div v-if="passed.length" class="relative rounded-2xl border border-slate-200/60 p-2.5">
                                    <div class="grid grid-cols-4 sm:grid-cols-5 gap-2">
                                        <div v-for="t in passed" :key="'p' + t" class="rounded-xl border py-2 text-center tabular-nums border-slate-200/50 bg-slate-50 text-slate-400">
                                            <span class="text-[13px] font-black leading-none">{{ fmt(t) }}</span>
                                        </div>
                                    </div>
                                    <div class="pointer-events-none absolute inset-0 rounded-2xl bg-slate-100/55 backdrop-grayscale" :style="{ backgroundImage: 'repeating-linear-gradient(135deg, rgba(100,116,139,0.12) 0 6px, transparent 6px 12px)' }"></div>
                                    <span class="pointer-events-none absolute -top-2 left-3 px-2 py-0.5 rounded-full bg-slate-200 text-[9px] font-bold uppercase tracking-wide text-slate-500">{{ t('timetable.elapsed') }}</span>
                                </div>

                                <div v-if="upcoming.length" class="flex items-center gap-2">
                                    <span class="h-2 w-2 rounded-full ring-4" :style="{ backgroundColor: lineColor, '--tw-ring-color': `color-mix(in oklab, ${lineColor} 22%, transparent)` }"></span>
                                    <span class="text-[11px] font-black tabular-nums text-slate-900">{{ t('common.now') }} {{ fmt(nowSecs) }}</span>
                                    <span class="h-px flex-1 bg-slate-200"></span>
                                    <span class="text-[10px] font-bold uppercase tracking-wide text-slate-400">{{ t('timetable.remaining', { count: upcoming.length }) }}</span>
                                </div>

                                <div class="grid grid-cols-4 sm:grid-cols-5 gap-2">
                                    <div
                                        v-for="(t2, i) in upcoming"
                                        :key="'u' + t2"
                                        class="rounded-xl border py-2 text-center tabular-nums transition-colors"
                                        :class="i === 0 ? 'border-transparent text-white shadow-sm' : 'border-slate-200/60 bg-white text-slate-800'"
                                        :style="i === 0 ? { backgroundColor: lineColor } : {}"
                                    >
                                        <span class="text-[13px] font-black leading-none">{{ fmt(t2) }}</span>
                                        <span v-if="i === 0" class="mt-0.5 block text-[8px] font-bold uppercase tracking-wide text-white/80">{{ t('timetable.nextUp') }}</span>
                                    </div>
                                </div>
                            </div>
                            <p class="mt-5 text-center text-[10px] text-slate-400">{{ t('timetable.scheduleNote') }}</p>
                        </div>
                    </template>

                    <!-- Scroll hint: floats up/down and fades until reaching the bottom -->
                    <Transition name="fade">
                        <div
                            v-if="canScrollMore"
                            class="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-10"
                        >
                            <div class="float-down h-7 w-7 grid place-items-center rounded-full bg-slate-900/70 text-white shadow-md">
                                <ChevronDown class="h-4 w-4" />
                            </div>
                        </div>
                    </Transition>
                </div>
            </div>
        </Transition>
    </Teleport>
</template>

<style scoped>
.timetable-enter-active,
.timetable-leave-active {
    transition: opacity 0.25s ease;
}
.timetable-enter-active > div,
.timetable-leave-active > div {
    transition: transform 0.3s ease;
}
.timetable-enter-from,
.timetable-leave-to {
    opacity: 0;
}
.timetable-enter-from > div,
.timetable-leave-to > div {
    transform: translateY(100%);
}

/* Scroll hint: gentle up/down float */
.float-down {
    animation: float-down 1.2s ease-in-out infinite;
}
@keyframes float-down {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(6px); }
}

/* Scroll hint fade in/out */
.fade-enter-active,
.fade-leave-active {
    transition: opacity 0.3s ease;
}
.fade-enter-from,
.fade-leave-to {
    opacity: 0;
}
</style>
