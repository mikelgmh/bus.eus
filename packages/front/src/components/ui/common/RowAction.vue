<template>
    <button 
        type="button"
        class="cursor-pointer p-2 text-slate-400 rounded-md hover:shadow-sm border border-transparent transition-all"
        :class="colorClasses"
        :title="title"
        @click.stop="emit('click', $event)"
    >
        <component :is="icon" :size="size" />
    </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
    title: string;
    icon: any; // Component type from lucide-vue-next
    color?: 'blue' | 'teal' | 'purple' | 'orange' | 'green' | 'red' | 'slate';
    variant?: 'white' | 'colored'; // 'white' = bg-white border-slate-200, 'colored' = bg-{color}-50 border-{color}-100
    size?: number;
}>(), {
    color: 'slate',
    variant: 'colored',
    size: 16
});

const emit = defineEmits(['click']);

const colorClasses = computed(() => {
    // Mapping of color+variant to specific Tailwind classes
    // This approach ensures Tailwind scanner picks up the full class strings if we were scanning this file, 
    // but even with dynamic construction, having them full here is safer.
    
    // Colored Variant: bg-{color}-50 text-{color}-600 border-{color}-100
    if (props.variant === 'colored') {
        switch (props.color) {
            case 'purple': return 'hover:text-purple-600 hover:border-purple-100 hover:bg-purple-50';
            case 'orange': return 'hover:text-orange-600 hover:border-orange-100 hover:bg-orange-50';
            case 'green': return 'hover:text-green-600 hover:border-green-100 hover:bg-green-50';
            case 'red': return 'hover:text-red-600 hover:border-red-100 hover:bg-red-50';
            case 'blue': return 'hover:text-blue-600 hover:border-blue-100 hover:bg-blue-50';
            case 'teal': return 'hover:text-teal-600 hover:border-teal-100 hover:bg-teal-50';
            default: return 'hover:text-slate-600 hover:border-slate-300 hover:bg-slate-100';
        }
    } 
    
    // White Variant: bg-white text-{color}-600 border-slate-200
    else {
        switch (props.color) {
            case 'blue': return 'hover:text-blue-600 hover:bg-white hover:border-slate-200';
            case 'teal': return 'hover:text-teal-600 hover:bg-white hover:border-slate-200';
            case 'purple': return 'hover:text-purple-600 hover:bg-white hover:border-slate-200';
            case 'orange': return 'hover:text-orange-600 hover:bg-white hover:border-slate-200';
            case 'green': return 'hover:text-green-600 hover:bg-white hover:border-slate-200';
            case 'red': return 'hover:text-red-600 hover:bg-white hover:border-slate-200';
            default: return 'hover:text-slate-600 hover:bg-white hover:border-slate-200';
        }
    }
});
</script>
