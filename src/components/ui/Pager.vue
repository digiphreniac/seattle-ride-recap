<script setup lang="ts">
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-vue'
import { computed } from 'vue'

/**
 * ‹ › arrows for a section header: flip through a list without adding height. No visible count (it
 * wrapped narrow headers onto two lines); rows carry their rank, and the arrows and a live region say
 * where you are. Hidden when it all fits.
 */
const props = defineProps<{ total: number; size: number; noun: string }>()
const page = defineModel<number>({ required: true })
const pages = computed(() => Math.max(1, Math.ceil(props.total / props.size)))
const from = computed(() => page.value * props.size + 1)
const to = computed(() => Math.min(props.total, (page.value + 1) * props.size))
</script>

<template>
  <div v-if="pages > 1" class="-my-2 flex shrink-0 items-center">
    <button type="button" class="btn size-10 p-0 hover:bg-soft disabled:opacity-30" :disabled="page === 0" :aria-label="`Previous ${size} ${noun} (showing ${from}–${to} of ${total})`" :title="`${from}–${to} of ${total}`" @click="page -= 1">
      <IconChevronLeft class="size-5" />
    </button>
    <button type="button" class="btn size-10 p-0 hover:bg-soft disabled:opacity-30" :disabled="page >= pages - 1" :aria-label="`Next ${size} ${noun} (showing ${from}–${to} of ${total})`" :title="`${from}–${to} of ${total}`" @click="page += 1">
      <IconChevronRight class="size-5" />
    </button>
    <span class="sr-only" aria-live="polite">{{ noun }} {{ from }} to {{ to }} of {{ total }}</span>
  </div>
</template>
