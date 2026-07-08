<template>
  <TransitionGroup 
    tag="div"
    class="odometer-container"
    :class="numberClass"
    name="digit-col"
  >
    <div 
      v-for="(strip, i) in strips" 
      :key="stripKeys[i]"
      class="digit-strip-container"
    >
      <!-- Reference: invisible but establishes the natural height/width -->
      <span class="digit-reference" aria-hidden="true">{{ strip[strip.length - 1] }}</span>
      
      <!-- Animated scrolling strip -->
      <!-- Key includes animationKey to force re-create (restart CSS animation) when value changes -->
      <div 
        :key="stripAnimKeys[i]"
        class="digit-strip"
        :style="{ 
          '--n': strip.length,
          'animation-duration': strip.length > 1 ? duration + 'ms' : '0ms'
        }"
      >
        <div 
          v-for="(char, j) in strip" 
          :key="j"
          class="digit-box"
        >
          {{ char }}
        </div>
      </div>
    </div>
  </TransitionGroup>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';

const props = withDefaults(defineProps<{
  value: number | string;
  duration?: number;
  numberClass?: string;
}>(), {
  duration: 2000,
  numberClass: ''
});

const prevValue = ref<string | number>(props.value);
const animationKey = ref(0);

// Build strips from old → new values
const strips = computed(() => {
  const startStr = String(prevValue.value);
  const endStr = String(props.value);

  const isNumeric = (c: string) => c >= '0' && c <= '9';

  const maxLength = Math.max(startStr.length, endStr.length);
  const startPadded = startStr.padStart(maxLength, ' ');
  const endPadded = endStr.padStart(maxLength, ' ');

  const result: (string | number)[][] = [];

  for (let i = 0; i < maxLength; i++) {
    const sChar = startPadded[i];
    const eChar = endPadded[i];

    if (isNumeric(sChar) && isNumeric(eChar)) {
      const startDigit = parseInt(sChar);
      const endDigit = parseInt(eChar);
      
      if (startDigit === endDigit) {
        result.push([endDigit]);
      } else {
        const strip = [];
        const goUp = startDigit < endDigit;
        let current = startDigit;
        const finish = goUp ? endDigit + 1 : endDigit - 1;
        
        while (current !== finish) {
          strip.push(current);
          current += goUp ? 1 : -1;
        }
        result.push(strip);
      }
    } else if (sChar === ' ' && isNumeric(eChar)) {
      const target = parseInt(eChar);
      const strip = [];
      for (let n = 0; n <= target; n++) strip.push(n);
      result.push(strip);
    } else {
      result.push([eChar]);
    }
  }
  return result;
});

// Stable unique keys per digit column position (right-aligned).
// When going from 2 digits to 3 digits, the rightmost columns keep 
// their keys so they don't re-animate, while the new leading digit gets a fresh key.
const stripKeys = computed(() => {
  const endStr = String(props.value);
  const maxLength = strips.value.length;
  
  return strips.value.map((_, i) => {
    // Position from the right: rightmost = 0, second-from-right = 1, etc.
    const posFromRight = maxLength - 1 - i;
    // Key: combine position-from-right with the current value string
    // so that new leading digits get a new key (triggering enter animation)
    // but existing right-side digits keep their position-based key.
    if (posFromRight < endStr.length) {
      // This position existed in the end value → stable key
      return `pos-right-${posFromRight}`;
    }
    // This position is being removed → also stable for leave animation
    return `pos-right-${posFromRight}-${animationKey.value}`;
  });
});

// Per-position animation keys. When a column's strip changes (needs animation),
// bump its key to force Vue to destroy+recreate the div, restarting the CSS animation.
// Columns where the digit didn't change (strip.length === 1) keep a stable key.
const stripAnimKeys = computed(() => {
  return strips.value.map((strip, i) => {
    const posFromRight = strips.value.length - 1 - i;
    // If the strip has only one item, no animation needed — stable key
    if (strip.length <= 1) return `anim-pos-${posFromRight}-static`;
    // Otherwise: include animationKey so the element is re-created
    return `anim-pos-${posFromRight}-${animationKey.value}`;
  });
});

watch(() => props.value, (newVal, oldVal) => {
  prevValue.value = oldVal;
  animationKey.value++;
});
</script>

<style scoped>
.odometer-container {
  display: inline-flex;
  align-items: baseline;
  line-height: normal;
}

.digit-strip-container {
  display: inline-flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
  height: 100%;
  vertical-align: baseline;
}

.digit-reference {
  visibility: hidden;
  pointer-events: none;
}

.digit-strip {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: max-content;
  animation: count forwards cubic-bezier(0.45, 0.05, 0.55, 0.95);
}

.digit-box {
  height: 1lh;
  min-height: 1.2em;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* ─── Scroll Animation ─────────────────────────────────────────────────────── */
@keyframes count {
  from {
    transform: translateY(0);
  }
  to {
    transform: translateY(calc(-100% + (100% / var(--n))));
  }
}

/* ─── Column Enter/Leave (digit count changing) ────────────────────────────── */
/* New digit column slides in from the left and fades in */
.digit-col-enter-active {
  transition: opacity 0.35s ease, transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1), width 0.3s ease;
}
/* Removed digit column fades out and slides right */
.digit-col-leave-active {
  transition: opacity 0.25s ease, transform 0.25s ease, width 0.3s ease;
  position: absolute; /* pull out of flow during leave so siblings don't jump */
}

.digit-col-enter-from {
  opacity: 0;
  transform: translateX(-0.4em);
}
.digit-col-enter-to {
  opacity: 1;
  transform: translateX(0);
}

.digit-col-leave-from {
  opacity: 1;
  transform: translateX(0);
}
.digit-col-leave-to {
  opacity: 0;
  transform: translateX(0.4em);
}

/* Siblings move smoothly when a column is added or removed */
.digit-col-move {
  transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}
</style>
