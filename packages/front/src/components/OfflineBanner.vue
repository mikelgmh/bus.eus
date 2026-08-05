<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useOffline } from "../composables/useOffline";

const { t } = useI18n();
const { isOffline } = useOffline();
</script>

<template>
    <Transition name="offline-fade">
        <div v-if="isOffline" class="fixed top-0 inset-x-0 z-50">
            <div class="mx-3 mt-3 flex items-center gap-2 rounded-xl bg-slate-900/90 text-white px-3.5 py-2.5 shadow-lg backdrop-blur-md">
                <span class="material-symbols-outlined text-[18px] text-amber-400">wifi_off</span>
                <p class="text-xs font-semibold">{{ t('offline.banner') }}</p>
            </div>
        </div>
    </Transition>
</template>

<style scoped>
.offline-fade-enter-active,
.offline-fade-leave-active {
    transition: opacity 0.25s ease, transform 0.25s ease;
}
.offline-fade-enter-from,
.offline-fade-leave-to {
    opacity: 0;
    transform: translateY(-8px);
}
</style>
