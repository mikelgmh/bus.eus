<script setup lang="ts">
import { ref, onMounted, onUnmounted, nextTick, provide } from "vue";

const props = withDefaults(defineProps<{ startOpen?: boolean }>(), { startOpen: false });

const contentEl = ref<HTMLElement | null>(null);

const visibleHeight = ref(250);
const isDragging = ref(false);
const startY = ref(0);
const startVisible = ref(0);

let snapMin = 44;
let snapPartial = 200;
let snapMax = 500;

function updateSnaps() {
    const vh = window.innerHeight;
    snapMax = vh * 0.85;
    snapPartial = snapMax * 0.65;
    snapMin = 44;
}

function onStart(clientY: number) {
    isDragging.value = true;
    startY.value = clientY;
    startVisible.value = visibleHeight.value;
}

function onMove(clientY: number) {
    if (!isDragging.value) return;
    const delta = startY.value - clientY;
    visibleHeight.value = Math.max(snapMin, Math.min(snapMax, startVisible.value + delta));
}

function onEnd() {
    if (!isDragging.value) return;
    isDragging.value = false;
    const snaps = [snapPartial, snapMax];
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

// Track scroll element for smart expand/collapse
let scrollEl: HTMLElement | null = null;
provide('registerScrollEl', (el: HTMLElement | null) => {
    scrollEl = el;
    return () => { scrollEl = null; };
});

let touchOnScroll = false;

// Touch handlers on the entire content area (covers search bar, header, etc.)
function onAreaTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1) return;
    startY.value = e.touches[0].clientY;
    startVisible.value = visibleHeight.value;
    touchOnScroll = scrollEl ? scrollEl.contains(e.target as HTMLElement) : false;
}

function onAreaTouchMove(e: TouchEvent) {
    if (e.touches.length !== 1) return;
    const dy = startY.value - e.touches[0].clientY;

    if (visibleHeight.value < snapMax) {
        // Expand on swipe up
        if (dy > 0) {
            e.preventDefault();
            visibleHeight.value = Math.min(snapMax, visibleHeight.value + dy);
        }
        return;
    }

    if (dy < 0) {
        // Collapse on swipe down
        // Only block collapse if touch is on scrollable area AND content is not at top
        const atTop = touchOnScroll ? (scrollEl ? scrollEl.scrollTop <= 0 : true) : true;
        if (atTop) {
            e.preventDefault();
            visibleHeight.value = Math.max(snapPartial, visibleHeight.value + dy);
        }
        return;
    }
}

function onAreaTouchEnd() {
    if (visibleHeight.value < snapMax || visibleHeight.value > snapPartial) {
        const snaps = [snapPartial, snapMax];
        const nearest = snaps.reduce((a, b) =>
            Math.abs(b - visibleHeight.value) < Math.abs(a - visibleHeight.value) ? b : a
        );
        if (visibleHeight.value !== nearest) visibleHeight.value = nearest;
    }
}

// Wheel handler on the entire sheet to expand/collapse
function onContentWheel(e: WheelEvent) {
    if (visibleHeight.value < snapMax && e.deltaY > 0) {
        // Scroll down while collapsed → expand
        visibleHeight.value = Math.min(snapMax, visibleHeight.value + e.deltaY * 0.5);
        e.preventDefault();
    } else if (visibleHeight.value >= snapMax && e.deltaY < 0) {
        // At max, scroll up → check if content is at top to collapse
        const scrollEl = contentEl.value?.querySelector('[data-scroll]') as HTMLElement | null;
        if (scrollEl && scrollEl.scrollTop <= 0) {
            visibleHeight.value = Math.max(snapPartial, visibleHeight.value + e.deltaY * 0.5);
            e.preventDefault();
        }
    }
    // e.deltaY > 0 at max: let content scroll naturally
}

onMounted(() => {
    updateSnaps();
    nextTick(() => {
        visibleHeight.value = props.startOpen ? snapMax : snapPartial;
    });
    window.addEventListener("resize", updateSnaps);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);
});

onUnmounted(() => {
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
                height: visibleHeight + 'px',
                transition: isDragging ? 'none' : 'height 0.4s cubic-bezier(0.32, 0.72, 0, 1)',
            }"
            @wheel="onContentWheel"
        >
            <div
                class="w-full flex justify-center pt-3 pb-1 cursor-grab active:cursor-grabbing shrink-0"
                @mousedown.stop="onMouseDown"
                @touchstart.stop="onTouchStart"
            >
                <div class="w-10 h-1.5 bg-gray-200 rounded-full"></div>
            </div>

            <div
                class="flex-1 overflow-hidden"
                @touchstart="onAreaTouchStart"
                @touchmove="onAreaTouchMove"
                @touchend="onAreaTouchEnd"
            >
                <slot />
            </div>
        </div>
    </div>
</template>
