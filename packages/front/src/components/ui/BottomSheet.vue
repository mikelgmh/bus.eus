<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick, provide, watch } from "vue";

const props = withDefaults(defineProps<{ startOpen?: boolean }>(), { startOpen: false });

const contentEl = ref<HTMLElement | null>(null);
const scrollArea = ref<HTMLElement | null>(null);

const visibleHeight = ref(250);
const isDragging = ref(false);
const startY = ref(0);
const startVisible = ref(0);
const contentHeight = ref(600);

let snapMin = 44;
let snapPartial = 200;
let snapMax = 500;
let resizeObserver: ResizeObserver | null = null;

const clampedHeight = computed(() => Math.min(visibleHeight.value, contentHeight.value));

function updateSnaps() {
    const vh = window.innerHeight;
    snapMax = vh * 0.85;
    snapPartial = snapMax * 0.65;
    snapMin = 44;
}

function measureContent() {
    if (contentEl.value) {
        const h = contentEl.value.scrollHeight;
        if (h > 0) contentHeight.value = h;
    }
}

function clampVisible(v: number): number {
    const max = Math.min(snapMax, contentHeight.value);
    return Math.max(snapMin, Math.min(max, v));
}

function onStart(clientY: number) {
    measureContent();
    isDragging.value = true;
    startY.value = clientY;
    startVisible.value = visibleHeight.value;
}

function onMove(clientY: number) {
    if (!isDragging.value) return;
    const delta = startY.value - clientY;
    visibleHeight.value = clampVisible(startVisible.value + delta);
}

function onEnd() {
    if (!isDragging.value) return;
    isDragging.value = false;
    const max = Math.min(snapMax, contentHeight.value);
    const snaps = [snapMin, snapPartial, snapMax].filter(s => s <= max);
    if (snaps.length === 0) snaps.push(max);
    const nearest = snaps.reduce((a, b) =>
        Math.abs(b - visibleHeight.value) < Math.abs(a - visibleHeight.value) ? b : a
    );
    visibleHeight.value = nearest;
}

function onMouseDown(e: MouseEvent) { onStart(e.clientY); }
function onTouchStart(e: TouchEvent) { onStart(e.touches[0].clientY); }

function sheetDragStart(e: MouseEvent | TouchEvent) {
    const clientY = 'touches' in e ? (e as TouchEvent).touches[0].clientY : (e as MouseEvent).clientY;
    onStart(clientY);
}
provide('sheetDragStart', sheetDragStart);
function onMouseMove(e: MouseEvent) { onMove(e.clientY); }
function onTouchMove(e: TouchEvent) {
    onMove(e.touches[0].clientY);
    if (isDragging.value) e.preventDefault();
}
function onMouseUp() { onEnd(); }
function onTouchEnd() { onEnd(); }

onMounted(() => {
    updateSnaps();
    nextTick(() => {
        visibleHeight.value = props.startOpen ? snapMax : snapPartial;
        measureContent();
    });

    if (contentEl.value) {
        resizeObserver = new ResizeObserver(() => {
            measureContent();
        });
        resizeObserver.observe(contentEl.value);
    }

    window.addEventListener("resize", () => { updateSnaps(); nextTick(measureContent); });
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);
});

watch(contentHeight, (h) => {
    if (h > 0 && visibleHeight.value > Math.min(snapMax, h)) {
        visibleHeight.value = Math.min(snapMax, h);
    }
});

onUnmounted(() => {
    if (resizeObserver) resizeObserver.disconnect();
    window.removeEventListener("resize", updateSnaps);
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
    window.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("touchend", onTouchEnd);
});
</script>

<template>
    <div class="absolute inset-0 z-30 pointer-events-none">
        <div
            ref="contentEl"
            class="absolute bottom-0 left-0 right-0 w-full pointer-events-auto bg-white rounded-t-3xl shadow-[0_-8px_30px_rgba(0,0,0,0.08)] flex flex-col"
            :style="{
                height: clampedHeight + 'px',
                transition: isDragging ? 'none' : 'height 0.4s cubic-bezier(0.32, 0.72, 0, 1)',
            }"
        >
            <div
                class="w-full flex justify-center pt-3 pb-1 cursor-grab active:cursor-grabbing shrink-0"
                @mousedown="onMouseDown"
                @touchstart="onTouchStart"
            >
                <div class="w-10 h-1.5 bg-gray-200 rounded-full"></div>
            </div>

            <slot />
        </div>
    </div>
</template>
