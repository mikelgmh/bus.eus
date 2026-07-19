<script setup lang="ts">
const props = defineProps<{
    size?: number;
    strokeWidth?: number;
    color?: string;
}>();

const size = computed(() => props.size ?? 12);
const strokeWidth = computed(() => props.strokeWidth ?? 3.5);
const color = computed(() => props.color ?? "currentColor");
</script>

<template>
    <svg
        :width="size"
        :height="size"
        viewBox="0 0 24 24"
        fill="none"
        :stroke="color"
        :stroke-width="strokeWidth"
        stroke-linecap="round"
        class="animate-wave"
        aria-hidden="true"
    >
        <path class="animate-arc-inner" d="M 8 13 A 5 5 0 0 1 16 13" />
        <path class="animate-arc-outer" d="M 4 8 A 11 11 0 0 1 20 8" />
    </svg>
</template>

<style scoped>
@keyframes waveInnerPulse {
    0%, 100% { opacity: 0.25; }
    30%, 70% { opacity: 1; }
}
@keyframes waveOuterPulse {
    0%, 100% { opacity: 0.25; }
    50%, 90% { opacity: 1; }
}
.animate-wave {
    animation: none;
}
.animate-arc-inner { animation: waveInnerPulse 1.8s infinite ease-in-out; }
.animate-arc-outer { animation: waveOuterPulse 1.8s infinite ease-in-out; }
</style>