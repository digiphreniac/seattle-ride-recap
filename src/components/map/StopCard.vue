<script setup lang="ts">
import { IconX } from '@tabler/icons-vue'
import type { Bullet } from '../../lib/bullets'
import RouteBullet from '../ui/RouteBullet.vue'

/**
 * Details for a tapped stop, or a short "Which stop?" list when several stops sit under the tap.
 * Drawn over the bottom of the map (a sheet on phones, a card on wider screens) so it never covers
 * the stop itself. Everything here is also in the stop lists, for screen readers.
 */
defineProps<{
  stop?: { name: string; detail: string; dates: string; routes: Array<{ key: string; label: string; bullet: Bullet }> } | null
  choices?: Array<{ id: string; name: string; detail: string }> | null
}>()
const emit = defineEmits<{ close: []; choose: [id: string]; focusRoute: [key: string] }>()
</script>

<template>
  <div
    v-if="stop || choices?.length"
    class="panel absolute inset-x-2 bottom-2 z-20 max-h-[60%] overflow-y-auto p-4 sm:right-auto sm:w-80"
    role="dialog"
    :aria-label="stop ? stop.name : 'Which stop?'"
  >
    <button type="button" class="btn absolute top-2 right-2 size-10 p-0 text-muted hover:text-fg" aria-label="Close" @click="emit('close')">
      <IconX class="size-4" />
    </button>
    <template v-if="stop">
      <p class="pr-10 text-[15px] leading-tight font-extrabold">{{ stop.name }}</p>
      <p class="mt-1 text-xs text-muted">{{ stop.detail }}</p>
      <p class="text-xs text-muted">{{ stop.dates }}</p>
      <div v-if="stop.routes.length" class="mt-3 flex flex-wrap gap-1.5">
        <button
          v-for="route in stop.routes"
          :key="route.key"
          type="button"
          class="rounded-sm p-0.5 hover:bg-soft"
          :aria-label="`Show route ${route.label} on the map`"
          :title="`Show the ${route.label} on the map`"
          @click="emit('focusRoute', route.key)"
        >
          <RouteBullet :bullet="route.bullet" />
        </button>
      </div>
    </template>
    <template v-else-if="choices">
      <p class="pr-10 text-[15px] font-extrabold">Which stop?</p>
      <ul class="mt-2 divide-y divide-line">
        <li v-for="choice in choices" :key="choice.id">
          <button type="button" class="w-full py-2.5 text-left hover:bg-soft" @click="emit('choose', choice.id)">
            <span class="block text-sm font-bold">{{ choice.name }}</span>
            <span class="block text-xs text-muted">{{ choice.detail }}</span>
          </button>
        </li>
      </ul>
    </template>
  </div>
</template>
