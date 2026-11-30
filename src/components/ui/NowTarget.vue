<script setup lang="ts">
import { IconFocus2 } from '@tabler/icons-vue'
import { computed } from 'vue'

/**
 * Replay's "now" mark: Tabler's focus-2 icon in ink over a page-colored copy (a halo, so it reads on
 * any line color). The map draws the same icon (lib/nowTarget.ts). `size` is the icon's box in px;
 * `weight` is the ink stroke in px.
 */
const props = withDefaults(defineProps<{ size?: number; weight?: number }>(), { size: 45, weight: 2 })
const units = (px: number) => (px * 24) / props.size
const ink = computed(() => units(props.weight))
const halo = computed(() => units(props.weight + 4))
</script>

<template>
  <span class="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
    <IconFocus2 :size="size" :stroke="String(halo)" class="absolute inset-0 text-bg" />
    <IconFocus2 :size="size" :stroke="String(ink)" class="absolute inset-0 text-fg" />
  </span>
</template>
