<script setup lang="ts">
import { IconArrowRight } from '@tabler/icons-vue'
import InfoTip from './InfoTip.vue'

/** `go` makes the whole box a button (e.g. Stops → the map); `goLabel` says where it goes. */
export type Stat = { label: string; value: string; detail?: string; hint?: string; go?: () => void; goLabel?: string }
defineProps<{ stats: Stat[] }>()
</script>

<!--
  A row of big numbers in a bordered strip: four across when the strip itself is wide enough
  (a container query, so it also works in narrow page columns), else two by two.
-->
<template>
  <div class="@container">
  <dl class="grid grid-cols-2 border-2 border-frame @min-[55rem]:grid-cols-4">
    <div
      v-for="(stat, i) in stats"
      :key="stat.label"
      class="group relative border-frame px-4 py-4 sm:px-5"
      :class="[
        i % 2 === 0 ? 'border-r-2' : 'border-r-0',
        i < stats.length - 1 ? '@min-[55rem]:border-r-2' : '@min-[55rem]:border-r-0',
        i < 2 ? 'border-b-2 @min-[55rem]:border-b-0' : '',
        stat.go ? 'hover:bg-soft' : '',
      ]"
    >
      <!-- The whole box is the button; the info tip sits above it so both stay usable. -->
      <button v-if="stat.go" type="button" class="absolute inset-0 cursor-pointer" :aria-label="`${stat.label}: ${stat.value}. ${stat.goLabel ?? ''}`" :title="stat.goLabel" @click="stat.go" />
      <dt class="label pointer-events-none relative flex items-center gap-1">
        {{ stat.label }}
        <span class="pointer-events-auto"><InfoTip v-if="stat.hint" :text="stat.hint" /></span>
        <IconArrowRight v-if="stat.go" class="ml-auto size-4 text-muted transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
      </dt>
      <dd class="narrow num pointer-events-none relative mt-1.5 text-[40px] leading-none font-extrabold @min-[55rem]:text-[46px]">{{ stat.value }}</dd>
      <dd v-if="stat.detail" class="pointer-events-none relative mt-1.5 text-[13px] text-muted">{{ stat.detail }}</dd>
    </div>
  </dl>
  </div>
</template>
