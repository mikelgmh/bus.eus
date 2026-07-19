<template>
  <Modal
    :isOpen="needRefresh"
    :onClose="() => {}"
    title="Nueva versión disponible"
    subtitle="Hay una actualización de bus.eus lista para instalar"
    maxWidth="max-w-sm"
  >
    <div class="space-y-4">
      <div class="flex items-center gap-3 bg-primary/5 rounded-2xl p-4">
        <span class="material-symbols-outlined text-primary text-2xl">system_update</span>
        <div>
          <p class="font-bold text-sm text-slate-900">Actualización disponible</p>
          <p class="text-xs text-slate-500 mt-0.5">La aplicación se recargará automáticamente para aplicar los cambios.</p>
        </div>
      </div>
    </div>

    <template #footer>
      <button
        @click="update"
        class="w-full bg-primary text-white font-bold px-8 py-3 rounded-xl hover:brightness-110 active:scale-95 transition-all cursor-pointer"
      >
        Actualizar ahora
      </button>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from "vue";
import Modal from "../ui/modals/Modal.vue";

const needRefresh = ref(false);
let updateFn: (() => void) | null = null;

onMounted(async () => {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

  try {
    const mod = "workbox-window";
    const { Workbox } = await import(mod);
    const wb = new Workbox("/sw.js", { scope: "/", type: "module" });

    wb.addEventListener("waiting", () => {
      needRefresh.value = true;
    });

    updateFn = () => {
      wb.messageSkipWaiting();
      window.location.reload();
    };

    wb.register();
  } catch {
    // SW registration not supported
  }
});

onUnmounted(() => {
  updateFn = null;
});

function update() {
  updateFn?.();
}
</script>
