<script setup lang="ts">
import { IconChevronDown, IconSearch } from '@tabler/icons-vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, ref } from 'vue'
import { bulletFor } from '../lib/bullets'
import { formatNumber } from '../lib/format'
import type { RouteTotal } from '../lib/stats'
import RouteBullet from './ui/RouteBullet.vue'

/**
 * Swap which ridden route shows in one row of the Lines view. The trigger is the row's own route
 * badge; the list has every ridden route by rides (searchable once there are many). Picking a route
 * already shown in another row swaps the two rows.
 */
const props = defineProps<{ current: RouteTotal; routes: RouteTotal[]; shown: string[]; row: number }>()
const emit = defineEmits<{ pick: [key: string] }>()
const open = ref(false)
const query = ref('')
const searchable = computed(() => props.routes.length > 10)

const options = computed(() => {
  const q = query.value.trim().toLowerCase()
  return props.routes
    .filter((route) => !q || route.label.toLowerCase().includes(q) || (route.route?.long ?? '').toLowerCase().includes(q))
    .map((route) => ({ route, bullet: bulletFor(route.route, route.label, route.color), row: props.shown.indexOf(route.key) }))
})

function pick(key: string) {
  emit('pick', key)
  open.value = false
  query.value = ''
}
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger
      class="flex min-h-10 items-center gap-1 rounded-sm pr-1 hover:bg-soft"
      :aria-label="`Row ${row + 1}: ${current.label}${current.route?.long ? `, ${current.route.long}` : ''}. Change route`"
      title="Change route"
    >
      <RouteBullet :bullet="bulletFor(current.route, current.label, current.color)" />
      <IconChevronDown class="size-4 text-muted" aria-hidden="true" />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent align="start" :side-offset="6" :collision-padding="12" class="panel z-30 flex max-h-[min(70vh,26rem)] w-[min(20rem,calc(100vw-1.5rem))] flex-col">
        <label v-if="searchable" class="flex items-center gap-2 border-b-2 border-frame px-3 py-2">
          <IconSearch class="size-4 shrink-0 text-muted" aria-hidden="true" />
          <input v-model="query" type="search" class="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" placeholder="Find a route: number or place" aria-label="Find a route" />
        </label>
        <ul class="overflow-y-auto py-1" :aria-label="`Routes for row ${row + 1}`">
          <li v-for="option in options" :key="option.route.key">
            <button
              type="button"
              :aria-current="option.route.key === current.key ? 'true' : undefined"
              class="flex min-h-11 w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-soft"
              :class="option.route.key === current.key ? 'bg-soft' : ''"
              @click="pick(option.route.key)"
            >
              <RouteBullet :bullet="option.bullet" size="sm" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-bold">{{ option.route.route?.long || option.route.label }}</span>
                <span class="block text-xs text-muted">{{ formatNumber(option.route.count) }} rides</span>
              </span>
              <span v-if="option.row >= 0" class="label shrink-0 text-muted">Row {{ option.row + 1 }}</span>
            </button>
          </li>
          <li v-if="!options.length" class="px-3 py-3 text-sm text-muted">No routes match.</li>
        </ul>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
