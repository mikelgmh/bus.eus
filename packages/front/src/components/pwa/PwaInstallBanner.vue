<template>
  <div
    v-if="showBanner"
    class="fixed bottom-0 left-0 right-0 z-50 p-3 pb-5"
    style="padding-bottom: calc(env(safe-area-inset-bottom) + 0.75rem)"
  >
    <div class="max-w-lg mx-auto bg-white rounded-2xl shadow-2xl border border-slate-200/50 p-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
      <div class="flex items-center gap-3 sm:flex-1 min-w-0">
        <div class="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0 overflow-hidden">
          <img src="/manifest-icon-192.maskable.png" alt="bus.eus" class="w-7 h-7" />
        </div>
        <div class="min-w-0">
          <p class="font-bold text-sm text-slate-900">{{ t('pwa.install.title') }}</p>
          <p class="text-xs text-slate-500 mt-0.5">{{ t('pwa.install.description') }}</p>
        </div>
      </div>
      <div class="flex items-center gap-2 sm:flex-shrink-0">
        <button
          @click="dismiss"
          class="flex-1 sm:flex-none font-bold text-xs text-slate-600 hover:text-slate-900 transition-colors py-2.5 sm:px-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
        >
          {{ t('pwa.install.later') }}
        </button>
        <button
          v-if="deferredPrompt"
          @click="install"
          class="flex-1 sm:flex-none font-bold text-xs text-white bg-primary hover:bg-primary/90 transition-colors py-2.5 sm:px-4 rounded-lg shadow-sm cursor-pointer"
        >
          {{ t('pwa.install.install') }}
        </button>
        <button
          v-else
          @click="showInstructions = true"
          class="flex-1 sm:flex-none font-bold text-xs text-white bg-primary hover:bg-primary/90 transition-colors py-2.5 sm:px-4 rounded-lg shadow-sm cursor-pointer"
        >
          {{ t('pwa.install.howToInstall') }}
        </button>
      </div>
    </div>
  </div>

  <Modal :isOpen="showInstructions" :onClose="closeInstructions" :title="t('pwa.install.instructionsTitle')" maxWidth="max-w-md">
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
        @click="closeInstructions"
        class="w-full font-bold text-sm text-white bg-primary hover:bg-primary/90 transition-colors py-3 rounded-lg shadow-sm cursor-pointer"
      >
        {{ t('pwa.install.gotIt') }}
      </button>
    </div>
  </Modal>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import Modal from "../ui/modals/Modal.vue";

const { t } = useI18n();

const showBanner = ref(false);
const deferredPrompt = ref<any>(null);
const showInstructions = ref(false);
const DISMISSED_KEY = "pwa-install-dismissed";

const isIOS = computed(() => {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
});

const installSteps = computed(() => {
  if (isIOS.value) {
    return [
      {
        title: t("pwa.install.ios.step1Title"),
        description: t("pwa.install.ios.step1Description"),
      },
      {
        title: t("pwa.install.ios.step2Title"),
        description: t("pwa.install.ios.step2Description"),
      },
      {
        title: t("pwa.install.ios.step3Title"),
        description: t("pwa.install.ios.step3Description"),
      },
    ];
  }
  return [
    {
      title: t("pwa.install.android.step1Title"),
      description: t("pwa.install.android.step1Description"),
    },
    {
      title: t("pwa.install.android.step2Title"),
      description: t("pwa.install.android.step2Description"),
    },
    {
      title: t("pwa.install.android.step3Title"),
      description: t("pwa.install.android.step3Description"),
    },
  ];
});

onMounted(() => {
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
  const isDismissed = localStorage.getItem(DISMISSED_KEY) === "true";
  if (isStandalone || isDismissed) return;

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt.value = e;
    showBanner.value = true;
  });

  window.addEventListener("appinstalled", () => {
    showBanner.value = false;
    deferredPrompt.value = null;
    localStorage.removeItem(DISMISSED_KEY);
  });

  showBanner.value = true;
});

const install = async () => {
  if (!deferredPrompt.value) return;
  deferredPrompt.value.prompt();
  const result = await deferredPrompt.value.userChoice;
  if (result.outcome === "accepted") {
    showBanner.value = false;
  }
  deferredPrompt.value = null;
};

const dismiss = () => {
  showBanner.value = false;
  deferredPrompt.value = null;
  localStorage.setItem(DISMISSED_KEY, "true");
};

const closeInstructions = () => {
  showInstructions.value = false;
};
</script>
