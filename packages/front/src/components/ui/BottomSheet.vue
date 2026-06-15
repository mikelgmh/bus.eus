<script setup lang="ts">
import { ref, onMounted, onUnmounted } from "vue";

const sheet = ref<HTMLElement | null>(null);

const translateY = ref(250);
const isDragging = ref(false);
const startY = ref(0);
const startTranslate = ref(0);
const state = ref<"open" | "partial" | "closed">("partial");

let snapPartial = 200;
let snapClosed = 500;

function updateSnaps() {
    const vh = window.innerHeight;
    const maxSheet = vh * 0.85;
    snapPartial = maxSheet * 0.35;
    snapClosed = maxSheet - 44;
}

function onStart(clientY: number) {
    isDragging.value = true;
    startY.value = clientY;
    startTranslate.value = translateY.value;
}

function onMove(clientY: number) {
    if (!isDragging.value) return;
    const delta = clientY - startY.value;
    translateY.value = Math.max(-20, Math.min(snapClosed + 20, startTranslate.value + delta));
}

function onEnd() {
    if (!isDragging.value) return;
    isDragging.value = false;
    const snaps = [0, snapPartial, snapClosed];
    const nearest = snaps.reduce((a, b) =>
        Math.abs(b - translateY.value) < Math.abs(a - translateY.value) ? b : a
    );
    translateY.value = nearest;
    state.value = nearest === 0 ? "open" : nearest === snapClosed ? "closed" : "partial";
}

function onMouseDown(e: MouseEvent) {
    onStart(e.clientY);
}

function onTouchStart(e: TouchEvent) {
    onStart(e.touches[0].clientY);
}

function onMouseMove(e: MouseEvent) {
    onMove(e.clientY);
}

function onTouchMove(e: TouchEvent) {
    onMove(e.touches[0].clientY);
    if (isDragging.value) e.preventDefault();
}

function onMouseUp() {
    onEnd();
}

function onTouchEnd() {
    onEnd();
}

onMounted(() => {
    updateSnaps();
    translateY.value = snapPartial;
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
    <div class="absolute inset-0 z-30 flex flex-col justify-end pointer-events-none">
        <div
            ref="sheet"
            class="w-full bg-white rounded-t-3xl shadow-[0_-8px_30px_rgba(0,0,0,0.08)] pointer-events-auto flex flex-col max-h-[85vh] will-change-transform"
            :style="{
                transform: `translateY(${translateY}px)`,
                transition: isDragging ? 'none' : 'transform 0.4s cubic-bezier(0.32, 0.72, 0, 1)',
            }"
        >
            <div
                class="w-full flex justify-center pt-3 pb-1 cursor-grab active:cursor-grabbing"
                @mousedown="onMouseDown"
                @touchstart="onTouchStart"
            >
                <div class="w-10 h-1.5 bg-gray-200 rounded-full"></div>
            </div>

            <slot />
        </div>
    </div>
</template>
