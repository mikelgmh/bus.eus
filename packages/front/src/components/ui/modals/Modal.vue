<template>
  <Teleport to="body" v-if="isMounted">
    <Transition name="modal">
      <div
        v-if="isOpen"
        class="fixed inset-0 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm z-60"
        @click.self="onClose"
      >
        <div
          class="relative w-full bg-white rounded-3xl shadow-2xl border border-[#DDE1E5] max-h-[calc(100dvh-2rem)] overflow-hidden flex flex-col"
          :class="maxWidth || 'max-w-xl'"
          @click.stop
        >
          <div class="shrink-0 px-4 sm:px-8 py-4 sm:py-6 flex justify-between items-center border-b border-[#DDE1E5] bg-[#F2F4F6]">
            <div>
              <h2 class="font-sans text-lg sm:text-xl font-bold text-slate-900">{{ title }}</h2>
              <p v-if="subtitle" class="text-xs text-slate-500 mt-1 font-medium">{{ subtitle }}</p>
            </div>
            <button
              @click="onClose"
              class="w-10 h-10 cursor-pointer flex items-center justify-center rounded-full hover:bg-slate-200 text-slate-600 transition-colors"
            >
              <X :size="20" />
            </button>
          </div>

          <div class="p-4 sm:p-8 flex-1 min-h-0 overflow-y-auto">
            <slot></slot>
          </div>

          <div v-if="$slots.footer" class="shrink-0 px-4 sm:px-8 py-4 sm:py-6 bg-[#F2F4F6] border-t border-[#DDE1E5] flex justify-end gap-3">
            <slot name="footer"></slot>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import { X } from "lucide-vue-next";

const isMounted = ref(false);

const props = defineProps<{
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
}>();

onMounted(() => { isMounted.value = true; });

const setBodyOverflow = (value: string) => {
  if (typeof document === "undefined") return;
  document.body.style.overflow = value;
};

onBeforeUnmount(() => { setBodyOverflow(""); });

watch(
  () => props.isOpen,
  (isOpen) => { setBodyOverflow(isOpen ? "hidden" : ""); },
  { immediate: true }
);
</script>

<style scoped>
.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.5s cubic-bezier(0.4, 0, 0.2, 1);
}
.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}
.modal-enter-active > div,
.modal-leave-active > div {
  transition: all 0.5s cubic-bezier(0.4, 0, 0.2, 1);
}
.modal-enter-from > div,
.modal-leave-to > div {
  opacity: 0;
  transform: scale(0.95) translateY(-1.5rem);
}
</style>
