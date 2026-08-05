<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { usePwaInstall } from "../../composables/usePwaInstall";
import { AVAILABLE_LANGUAGES } from "../../constants/languages";
import { changeLanguage } from "../../utils/language-manager";
import { listArrivalAlerts, cancelArrivalAlert, type ArrivalAlert } from "../../lib/push";
import Modal from "../../components/ui/modals/Modal.vue";

const CONSENT_KEY = "bus.eus-consent";
const { t, locale } = useI18n();
const { showInstructions, isInstalled, install, canInstall } = usePwaInstall();

const isPwaInstalled = ref(true);

const activeLocale = ref(locale.value as string);

function setLocale(code: string) {
    changeLanguage(code);
    activeLocale.value = code;
}

const arrivalAlerts = ref<ArrivalAlert[]>([]);

async function loadArrivalAlerts() {
    arrivalAlerts.value = await listArrivalAlerts().catch(() => []);
}

async function cancelAlert(id: number) {
    await cancelArrivalAlert(id);
    arrivalAlerts.value = arrivalAlerts.value.filter((a) => a.id !== id);
}

onMounted(() => {
    isPwaInstalled.value = isInstalled();
    loadArrivalAlerts();
});

function resetConsent() {
    localStorage.removeItem(CONSENT_KEY);
    window.location.reload();
}

async function handleInstall() {
    if (canInstall()) {
        await install();
    } else {
        showInstructions.value = true;
    }
}

const isIOS = typeof navigator !== "undefined" && (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const installSteps = [
    isIOS
        ? { title: t("pwa.install.ios.step1Title"), description: t("pwa.install.ios.step1Description") }
        : { title: t("pwa.install.android.step1Title"), description: t("pwa.install.android.step1Description") },
    isIOS
        ? { title: t("pwa.install.ios.step2Title"), description: t("pwa.install.ios.step2Description") }
        : { title: t("pwa.install.android.step2Title"), description: t("pwa.install.android.step2Description") },
    isIOS
        ? { title: t("pwa.install.ios.step3Title"), description: t("pwa.install.ios.step3Description") }
        : { title: t("pwa.install.android.step3Title"), description: t("pwa.install.android.step3Description") },
];
</script>

<template>
    <main class="h-dvh overflow-y-auto bg-slate-50 text-slate-900 pb-24 no-scrollbar">
        <header class="sticky top-0 z-30 bg-gradient-to-br from-slate-700 to-slate-500 text-white rounded-b-3xl shadow-lg shadow-slate-700/30">
            <div class="px-5 pt-8 pb-5">
                <p class="text-xs font-medium uppercase tracking-[0.18em] text-white/70">
                    {{ t('settings.kicker') }}
                </p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight">{{ t('settings.title') }}</h1>
            </div>
        </header>

        <div class="px-4 mt-4 flex flex-col gap-4">
                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">{{ t('settings.language') }}</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 overflow-hidden">
                        <div class="p-4">
                            <div class="flex items-center gap-3 mb-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">translate</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.language') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.languageDescription') }}</p>
                                </div>
                            </div>
                            <div class="flex gap-2">
                                <button
                                    v-for="lang in AVAILABLE_LANGUAGES"
                                    :key="lang.code"
                                    @click="setLocale(lang.code)"
                                    :class="['flex-1 rounded-xl py-2.5 text-sm font-bold transition-all cursor-pointer', activeLocale === lang.code ? 'bg-primary text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200']"
                                >
                                    {{ lang.nativeName }}
                                </button>
                            </div>
                        </div>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">{{ t('settings.legal') }}</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 overflow-hidden">
                        <a href="/privacidad" target="_blank" class="flex items-center justify-between px-5 py-4 hover:bg-slate-50 active:bg-slate-100 transition-colors border-b border-slate-100">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">shield</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.privacyPolicy') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.privacyPolicyDesc') }}</p>
                                </div>
                            </div>
                            <span class="material-symbols-outlined text-slate-400 text-[20px]">open_in_new</span>
                        </a>
                        <a href="/terminos" target="_blank" class="flex items-center justify-between px-5 py-4 hover:bg-slate-50 active:bg-slate-100 transition-colors">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">description</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.termsOfUse') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.termsOfUseDesc') }}</p>
                                </div>
                            </div>
                            <span class="material-symbols-outlined text-slate-400 text-[20px]">open_in_new</span>
                        </a>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">{{ t('settings.mapAttribution') }}</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 overflow-hidden">
                        <a href="https://www.openstreetmap.org/copyright" target="_blank" class="flex items-center justify-between px-5 py-4 hover:bg-slate-50 active:bg-slate-100 transition-colors border-b border-slate-100">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">public</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.osm') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.osmDesc') }}</p>
                                </div>
                            </div>
                            <span class="material-symbols-outlined text-slate-400 text-[20px]">open_in_new</span>
                        </a>
                        <a href="https://carto.com/attributions" target="_blank" class="flex items-center justify-between px-5 py-4 hover:bg-slate-50 active:bg-slate-100 transition-colors">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">map</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.carto') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.cartoDesc') }}</p>
                                </div>
                            </div>
                            <span class="material-symbols-outlined text-slate-400 text-[20px]">open_in_new</span>
                        </a>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">{{ t('settings.app') }}</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 overflow-hidden">
                        <button v-if="!isPwaInstalled" @click="handleInstall" class="w-full flex items-center justify-between px-5 py-4 hover:bg-slate-50 active:bg-slate-100 transition-colors text-left cursor-pointer">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">download</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.installApp') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.installAppDesc') }}</p>
                                </div>
                            </div>
                            <span class="material-symbols-outlined text-slate-400 text-[20px]">chevron_right</span>
                        </button>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">{{ t('settings.pushNotifications') }}</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 overflow-hidden">
                        <div class="px-5 py-4 border-b border-slate-100">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">notifications_active</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.pushNotifications') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.pushNotificationsDesc') }}</p>
                                </div>
                            </div>
                        </div>
                        <div v-if="arrivalAlerts.length" class="divide-y divide-slate-100">
                            <div v-for="a in arrivalAlerts" :key="a.id" class="flex items-center justify-between px-5 py-3">
                                <div class="min-w-0">
                                    <p class="font-bold text-sm text-slate-900 truncate">{{ t('push.remindLabel') }} · {{ a.line }}</p>
                                    <p class="text-xs text-slate-500 truncate">{{ a.stopCode }}<span v-if="a.destination"> · {{ a.destination }}</span> · {{ a.minutes }} min</p>
                                </div>
                                <button @click="cancelAlert(a.id)" class="shrink-0 ml-2 px-3 py-1.5 rounded-lg bg-red-50 text-red-600 text-xs font-bold active:scale-95 transition-transform cursor-pointer">
                                    {{ t('push.cancelAlert') }}
                                </button>
                            </div>
                        </div>
                        <div v-else class="px-5 py-4">
                            <p class="text-xs text-slate-400">{{ t('push.manageInSettings') }}</p>
                        </div>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">{{ t('settings.privacy') }}</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 overflow-hidden">
                        <div class="px-5 py-4 border-b border-slate-100">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">analytics</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.umamiAnalytics') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.umamiAnalyticsDesc') }}</p>
                                </div>
                            </div>
                        </div>
                        <div class="px-5 py-4 border-b border-slate-100">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">location_on</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.location') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.locationDesc') }}</p>
                                </div>
                            </div>
                        </div>
                        <button @click="resetConsent" class="w-full flex items-center justify-between px-5 py-4 hover:bg-slate-50 active:bg-slate-100 transition-colors text-left cursor-pointer">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-red-500 text-[22px]">refresh</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">{{ t('settings.resetConsent') }}</p>
                                    <p class="text-xs text-slate-500 mt-0.5">{{ t('settings.resetConsentDesc') }}</p>
                                </div>
                            </div>
                        </button>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">{{ t('settings.developer') }}</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 px-5 py-3 space-y-1">
                        <p class="font-bold text-sm text-slate-900">{{ t('settings.developerName') }}</p>
                        <p class="text-xs text-slate-500">{{ t('settings.developerRole') }}</p>
                        <a href="https://mikelgranero.com" target="_blank" class="text-xs text-primary hover:underline inline-flex items-center gap-1 mt-1">
                            <span>mikelgranero.com</span>
                            <span class="material-symbols-outlined text-[14px]">open_in_new</span>
                        </a>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">{{ t('settings.about') }}</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 px-5 py-4 space-y-1">
                        <p class="font-bold text-sm text-slate-900">Bus.eus</p>
                        <p class="text-xs text-slate-500">{{ t('settings.aboutDesc') }}</p>
                        <p class="text-xs text-slate-400 mt-2">{{ t('settings.copyright') }}</p>
                    </div>
                </section>
            </div>
    </main>

    <Modal :isOpen="showInstructions" :onClose="() => showInstructions = false" :title="t('pwa.install.instructionsTitle')" maxWidth="max-w-md">
        <div class="space-y-6 py-2">
            <div class="space-y-4">
                <div v-for="(step, idx) in installSteps" :key="idx" class="flex gap-4">
                    <div class="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <span class="font-bold text-primary text-sm">{{ idx + 1 }}</span>
                    </div>
                    <div class="pt-0.5">
                        <p class="font-bold text-sm text-slate-900">{{ step.title }}</p>
                        <p class="text-xs text-slate-500 mt-1 leading-relaxed">{{ step.description }}</p>
                    </div>
                </div>
            </div>
            <button
                @click="showInstructions = false"
                class="w-full font-bold text-sm text-white bg-primary hover:bg-primary/90 transition-colors py-3 rounded-lg shadow-sm cursor-pointer"
            >
                {{ t('pwa.install.gotIt') }}
            </button>
        </div>
    </Modal>
</template>
