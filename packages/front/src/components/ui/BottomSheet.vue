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

// Touch handling for the scrollable list (registered via provide/inject)
// Only intercepts touchmove when sheet needs to expand/collapse; otherwise lets native scroll work.
provide('registerScrollEl', (el: HTMLElement | null) => {
    if (!el) return () => {};
    let tsY = 0;
    let moveHandler: ((e: TouchEvent) => void) | null = null;

    function attachMove() {
        if (moveHandler) return;
        moveHandler = (e: TouchEvent) => {
            if (e.touches.length !== 1) return;
            const dy = tsY - e.touches[0].clientY;

            if (visibleHeight.value < snapMax) {
                // Collapsed → expand on swipe up
                if (dy > 0) {
                    e.preventDefault();
                    visibleHeight.value = Math.min(snapMax, visibleHeight.value + dy);
                }
                return;
            }

            if (dy < 0 && el.scrollTop <= 0) {
                // At top, swiping down → collapse
                e.preventDefault();
                visibleHeight.value = Math.max(snapPartial, visibleHeight.value + dy);
                return;
            }

            // Normal scroll: detach ourselves so native scrolling is unhindered
            el.removeEventListener('touchmove', moveHandler!);
            moveHandler = null;
        };
        el.addEventListener('touchmove', moveHandler, { passive: false });
    }

    function detachMove() {
        if (moveHandler) {
            el.removeEventListener('touchmove', moveHandler);
            moveHandler = null;
        }
    }

    const onTS = (e: TouchEvent) => {
        if (e.touches.length !== 1) return;
        tsY = e.touches[0].clientY;
        // Attach move handler only if we might need to intercept
        if (visibleHeight.value < snapMax || (visibleHeight.value >= snapMax && el.scrollTop <= 0)) {
            attachMove();
        }
    };

    const onTE = () => {
        detachMove();
        if (visibleHeight.value < snapMax || visibleHeight.value > snapPartial) {
            const snaps = [snapPartial, snapMax];
            const nearest = snaps.reduce((a, b) =>
                Math.abs(b - visibleHeight.value) < Math.abs(a - visibleHeight.value) ? b : a
            );
            if (visibleHeight.value !== nearest) visibleHeight.value = nearest;
        }
    };

    el.addEventListener('touchstart', onTS, { passive: true });
    el.addEventListener('touchend', onTE);

    return () => {
        detachMove();
        el.removeEventListener('touchstart', onTS);
        el.removeEventListener('touchend', onTE);
    };
});

// Touch handling for non-scrollable areas (search bar, header, etc.)
function onHeaderTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1) return;
    startY.value = e.touches[0].clientY;
    startVisible.value = visibleHeight.value;
}

function onHeaderTouchMove(e: TouchEvent) {
    if (e.touches.length !== 1) return;
    const dy = startY.value - e.touches[0].clientY;

    if (dy > 0) {
        // Swipe up → expand
        e.preventDefault();
        visibleHeight.value = Math.min(snapMax, Math.max(snapPartial, visibleHeight.value + dy * 0.5));
    } else if (dy < 0) {
        // Swipe down → collapse (header is never scrollable, always collapse)
        e.preventDefault();
        visibleHeight.value = Math.max(snapPartial, Math.min(snapMax, visibleHeight.value + dy * 0.5));
    }
}

function onHeaderTouchEnd() {
    if (visibleHeight.value < snapMax || visibleHeight.value > snapPartial) {
        const snaps = [snapPartial, snapMax];
        const nearest = snaps.reduce((a, b) =>
            Math.abs(b - visibleHeight.value) < Math.abs(a - visibleHeight.value) ? b : a
        );
        if (visibleHeight.value !== nearest) visibleHeight.value = nearest;
    }
}

// Wheel handler
function onContentWheel(e: WheelEvent) {
    if (visibleHeight.value < snapMax && e.deltaY > 0) {
        visibleHeight.value = Math.min(snapMax, visibleHeight.value + e.deltaY * 0.5);
        e.preventDefault();
    } else if (visibleHeight.value >= snapMax && e.deltaY < 0) {
        const scrollEl = contentEl.value?.querySelector('[data-scroll]') as HTMLElement | null;
        if (scrollEl && scrollEl.scrollTop <= 0) {
            visibleHeight.value = Math.max(snapPartial, visibleHeight.value + e.deltaY * 0.5);
            e.preventDefault();
        }
    }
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
                class="shrink-0"
                @touchstart="onHeaderTouchStart"
                @touchmove="onHeaderTouchMove"
                @touchend="onHeaderTouchEnd"
            >
                <slot name="header" />
            </div>

            <div class="flex-1 overflow-hidden">
                <slot />
            </div>
        </div>
    </div>
</template>
