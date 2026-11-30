<script setup lang="ts" generic="T extends string">
import { ToggleGroupItem, ToggleGroupRoot } from 'reka-ui'

/** `band` is for use on the dark sign bands; `page` is for use on the page background. */
withDefaults(defineProps<{ options: Array<{ value: T; label: string; disabled?: boolean; reason?: string }>; label: string; tone?: 'band' | 'page' }>(), { tone: 'page' })
const model = defineModel<T | null>({ required: true })

function update(value: unknown) {
  // Ignore clicks that would deselect the current option.
  if (typeof value === 'string' && value) model.value = value as T
}
</script>

<template>
  <ToggleGroupRoot
    type="single"
    :model-value="model ?? undefined"
    :aria-label="label"
    class="flex max-w-full gap-1 overflow-x-auto [scrollbar-width:none]"
    @update:model-value="update"
  >
    <ToggleGroupItem
      v-for="option in options"
      :key="option.value"
      :value="option.value"
      :disabled="option.disabled"
      :title="option.reason"
      class="shrink-0 rounded-full px-3 py-1.5 text-[13px] font-bold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-35"
      :class="
        tone === 'band'
          ? 'text-band-muted hover:text-band-fg data-[state=on]:bg-band-fg data-[state=on]:text-band'
          : 'text-muted hover:text-fg data-[state=on]:bg-fg data-[state=on]:text-bg'
      "
    >
      {{ option.label }}
    </ToggleGroupItem>
  </ToggleGroupRoot>
</template>
