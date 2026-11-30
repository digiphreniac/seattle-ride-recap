<script setup lang="ts">
import type { Bullet } from '../../lib/bullets'

withDefaults(defineProps<{ bullet: Bullet; size?: 'sm' | 'md' | 'lg' }>(), { size: 'md' })
</script>

<!-- A route bullet, as on station signs: circles for rail and ferries, rounded squares for buses. -->
<template>
  <span
    class="narrow inline-flex shrink-0 items-center justify-center leading-none font-black"
    :class="[
      bullet.round ? 'rounded-full' : 'rounded-[22%]',
      size === 'sm' ? 'size-6 text-[11px]' : size === 'lg' ? 'size-11 text-lg' : 'size-8 text-sm',
    ]"
    :style="{ background: bullet.color, color: bullet.textColor }"
  >{{ bullet.text }}</span>
</template>
