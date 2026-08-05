<script setup lang="ts">
import { ref, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import Modal from "./ui/modals/Modal.vue";
import { trackEvent } from "../lib/umami";

const CONSENT_KEY = "bus.eus-consent";
const isOpen = ref(false);
const hasAccepted = ref(false);
const loading = ref(true);
const { t } = useI18n();

onMounted(() => {
    const stored = localStorage.getItem(CONSENT_KEY);
    if (stored === "accepted") {
        hasAccepted.value = true;
    } else {
        isOpen.value = true;
        trackEvent("consent_shown");
    }
    loading.value = false;
});

function accept() {
    localStorage.setItem(CONSENT_KEY, "accepted");
    hasAccepted.value = true;
    isOpen.value = false;
    trackEvent("consent_accepted");
}
</script>

<template>
    <div v-if="!loading && !hasAccepted">
        <Modal
            :is-open="isOpen"
            :on-close="() => {}"
            :title="t('consent.title')"
            :subtitle="t('consent.subtitle')"
            max-width="max-w-lg"
        >
            <div class="space-y-5">
                <p class="text-sm text-slate-600 leading-relaxed">
                    {{ t('consent.intro') }}
                </p>

                <div class="bg-primary/5 border border-primary/10 rounded-2xl p-4 space-y-3">
                    <h3 class="font-bold text-sm text-slate-900 flex items-center gap-2">
                        <span class="material-symbols-outlined text-primary text-[18px]">analytics</span>
                        {{ t('consent.analyticsTitle') }}
                    </h3>
                    <p class="text-xs text-slate-600 leading-relaxed" v-html="t('consent.analyticsDesc')"></p>
                </div>

                <div class="bg-primary/5 border border-primary/10 rounded-2xl p-4 space-y-3">
                    <h3 class="font-bold text-sm text-slate-900 flex items-center gap-2">
                        <span class="material-symbols-outlined text-primary text-[18px]">location_on</span>
                        {{ t('consent.locationTitle') }}
                    </h3>
                    <p class="text-xs text-slate-600 leading-relaxed" v-html="t('consent.locationDesc')"></p>
                </div>

                <div class="bg-amber-50 border border-amber-200 rounded-2xl p-4">
                    <p class="text-xs text-amber-800 leading-relaxed" v-html="t('consent.important')"></p>
                </div>

                <div class="flex flex-col gap-2 text-sm">
                    <a href="/privacidad" target="_blank" class="text-primary font-bold hover:underline flex items-center gap-1">
                        <span class="material-symbols-outlined text-[16px]">open_in_new</span>
                        {{ t('consent.privacyPolicy') }}
                    </a>
                    <a href="/terminos" target="_blank" class="text-primary font-bold hover:underline flex items-center gap-1">
                        <span class="material-symbols-outlined text-[16px]">open_in_new</span>
                        {{ t('consent.termsOfUse') }}
                    </a>
                </div>
            </div>

            <template #footer>
                <button
                    @click="accept"
                    class="w-full sm:w-auto bg-primary text-white font-bold px-8 py-3 rounded-xl hover:brightness-110 active:scale-95 transition-all cursor-pointer"
                >
                    {{ t('consent.accept') }}
                </button>
            </template>
        </Modal>
    </div>
</template>
