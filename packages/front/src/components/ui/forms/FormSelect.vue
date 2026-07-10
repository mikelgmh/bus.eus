<template>
  <div class="space-y-1">
    <label :class="[`block text-sm text-on-surface px-1`, labelWeightClass]">
      {{ label }}<span v-if="required" class="ml-1 text-red-500" aria-hidden="true">*</span>
    </label>
    <select
      :value="modelValue"
      @change="$emit('update:modelValue', $event.target.value)"
      :disabled="disabled"
      :required="required"
      :aria-invalid="!!errorMessage"
      :aria-describedby="errorMessage ? errorId : undefined"
      :class="[
        'w-full select rounded-xl px-4 leading-5 focus:ring-2 transition-all disabled:opacity-70 disabled:cursor-not-allowed',
        customHeight,
        customTextSize,
        customTextColor,
        customInputClass,
        errorMessage
          ? 'bg-red-50 border border-red-400 focus:ring-red-300'
          : 'bg-[#F2F4F6] border-none focus:ring-primary/40 focus:bg-white'
      ]"
    >
      <slot>
        <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
      </slot>
    </select>
    <p v-if="errorMessage" :id="errorId" class="px-1 text-xs font-medium text-red-500">{{ errorMessage }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

interface OptionValue {
  value: string;
  label: string;
}

const props = defineProps<{
  label: string;
  modelValue: string;
  options?: OptionValue[];
  disabled?: boolean;
  required?: boolean;
  errorMessage?: string;
  inputHeight?: string;
  textSize?: string;
  textColor?: string;
  inputClass?: string;
  labelWeight?: string;
}>();

const disabled = props.disabled ?? false;
const required = props.required ?? false;

const customHeight = computed(() => props.inputHeight ?? 'h-12');
const customTextSize = computed(() => props.textSize ?? 'text-sm');
const customTextColor = computed(() => props.textColor ?? 'text-slate-900');
const customInputClass = computed(() => props.inputClass ?? '');
const labelWeightClass = computed(() => props.labelWeight ?? 'font-semibold');

const errorId = `field-error-${Math.random().toString(36).slice(2, 8)}`;

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
}>();
</script>
