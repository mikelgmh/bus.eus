<template>
    <button 
        type="button" 
        class="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer shadow-sm"
        :class="variantClasses"
        @click="$emit('click', $event)"
    >
        <component :is="icon" :size="size" v-if="icon" />
        <span>{{ text }}</span>
    </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
    text: string;
    icon?: any;
    size?: number;
    variant?: 'primary' | 'secondary' | 'danger';
}>(), {
    size: 16,
    variant: 'primary'
});

defineEmits(['click']);

const variantClasses = computed(() => {
    switch (props.variant) {
        case 'primary':
            return 'bg-teal-600 hover:bg-teal-700 text-white shadow-teal-600/20';
        case 'secondary':
            return 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50';
        case 'danger':
            return 'bg-red-600 hover:bg-red-700 text-white shadow-red-600/20';
        default:
            return 'bg-teal-600 hover:bg-teal-700 text-white shadow-teal-600/20';
    }
});
</script>
