<template>
  <div class="space-y-1">
    <label v-if="!props.hideLabel" :class="[`block text-sm text-on-surface px-1`, labelWeightClass]">
      {{ label }}<span v-if="required" class="ml-1 text-red-500" aria-hidden="true">*</span>
    </label>
    <div class="relative">
      <div v-if="iconStart" class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none">
        <component :is="iconStart" :size="18" />
      </div>
      <div v-if="prefixText" class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-xs font-semibold tracking-[0.18em] uppercase pointer-events-none">
        {{ prefixText }}
      </div>
      <input
        :type="innerType"
        :placeholder="placeholder"
        :value="modelValue"
        :disabled="disabled"
        :required="required"
        :aria-label="props.hideLabel ? label : undefined"
        :aria-invalid="!!errorMessage"
        :aria-describedby="errorMessage ? errorId : undefined"
        :step="step"
        :min="min"
        :max="max"
        :inputmode="inputmode"
        :pattern="pattern"
        @input="handleInput"
        :class="[
          'w-full rounded-xl leading-5 focus:ring-2 transition-all',
          customHeight,
          customTextSize,
          customTextColor,
          prefixPadding,
          suffixPadding,
          customInputClass,
          disabled
            ? 'bg-[#E0E3E5] cursor-not-allowed focus:ring-transparent border-none'
            : errorMessage
              ? 'bg-red-50 border border-red-400 focus:ring-red-300'
              : 'bg-[#F2F4F6] border-none focus:ring-primary/40'
        ]"
      />

      <div v-if="iconEnd" class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none">
        <component :is="iconEnd" :size="18" />
      </div>
      <div v-if="suffixText" class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 text-xs font-semibold tracking-[0.18em] uppercase pointer-events-none">
        {{ suffixText }}
      </div>

      <button
        v-if="type === 'password'"
        type="button"
        @click.prevent="togglePasswordVisibility"
        class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 transition-transform duration-200"
        :class="showPassword ? 'rotate-180' : ''"
        :aria-label="showPassword ? 'Hide password' : 'Show password'"
      >
        <component :is="showPassword ? EyeOff : Eye" :size="18" />
      </button>
    </div>
    <p v-if="errorMessage" :id="errorId" class="px-1 text-xs font-medium text-red-500">{{ errorMessage }}</p>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, type Component } from 'vue';
import { Eye, EyeOff } from 'lucide-vue-next';

const props = defineProps<{
  label: string;
  modelValue: string|number;
  type?: 'text' | 'password' | 'email' | 'number' | 'date' | 'time';
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  errorMessage?: string;
  step?: string | number;
  min?: string | number;
  max?: string | number;
  inputmode?: 'email' | 'url' | 'search' | 'text' | 'none' | 'tel' | 'numeric' | 'decimal';
  pattern?: string;
  iconStart?: Component;
  iconEnd?: Component;
  prefixText?: string;
  suffixText?: string;
  inputHeight?: string;
  textSize?: string;
  textColor?: string;
  inputClass?: string;
  labelWeight?: string;
  hideLabel?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: string | number): void;
}>();

const errorId = `field-error-${Math.random().toString(36).slice(2, 8)}`;

const showPassword = ref(false);

const innerType = computed(() => {
  if (props.type === 'password') {
    return showPassword.value ? 'text' : 'password';
  }
  return props.type || 'text';
});

const prefixPadding = computed(() => {
  if (props.iconStart && props.prefixText) return 'pl-24';
  if (props.prefixText) return 'pl-20';
  if (props.iconStart) return 'pl-11';
  return 'px-4';
});

const suffixPadding = computed(() => {
  if (props.iconEnd && props.suffixText) return 'pr-24';
  if (props.suffixText) return 'pr-20';
  if (props.iconEnd || props.type === 'password') return 'pr-11';
  return 'pr-4';
});

const customHeight = computed(() => props.inputHeight ?? 'h-12');
const customTextSize = computed(() => props.textSize ?? 'text-sm');
const customTextColor = computed(() => props.textColor ?? 'text-slate-900');
const customInputClass = computed(() => props.inputClass ?? '');
const labelWeightClass = computed(() => props.labelWeight ?? 'font-semibold');

function togglePasswordVisibility() {
  showPassword.value = !showPassword.value;
}

function handleInput(event: Event) {
  const target = event.target as HTMLInputElement;
  const value = target.value;

  if (props.type === 'number') {
    if (value === '') {
      emit('update:modelValue', '');
      return;
    }
    const normalized = value.replace(',', '.');
    const parsed = Number(normalized);
    emit('update:modelValue', Number.isNaN(parsed) ? value : parsed);
    return;
  }

  emit('update:modelValue', value);
}
</script>
