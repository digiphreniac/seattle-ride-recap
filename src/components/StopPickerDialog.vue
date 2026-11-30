<script setup lang="ts">
import { IconSearch, IconX } from '@tabler/icons-vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { computed, ref, watch } from 'vue'
import { bulletFor } from '../lib/bullets'
import { routeColor } from '../lib/colors'
import { matchText, scoreText } from '../lib/orca/location'
import { agencyIdFor } from '../lib/orca/match'
import type { Stop } from '../lib/transit-data'
import { useSession, type UnplacedLocation } from '../stores/session'
import RouteBullet from './ui/RouteBullet.vue'

const props = defineProps<{ location: UnplacedLocation | null }>()
const emit = defineEmits<{ close: [] }>()
const session = useSession()
const query = ref('')

watch(
  () => props.location,
  (location) => (query.value = location?.stopLabel ?? ''),
)

const results = computed(() => {
  const index = session.transit
  const text = matchText(query.value)
  if (!index || text.length < 2) return []
  const agency = props.location ? agencyIdFor(props.location.agency) : null
  const scored: Array<{ stop: Stop; score: number }> = []
  for (const stop of index.stops) {
    let score = scoreText(text, stop.search, stop.tokens)
    if (score < 0.3) continue
    if (agency && stop.agency === agency) score += 0.05
    scored.push({ stop, score })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, 8)
})

async function choose(stop: Stop) {
  if (props.location) await session.setManualPick(props.location.rawLocation, stop.id)
  emit('close')
}
</script>

<template>
  <DialogRoot :open="location != null" @update:open="(open) => !open && emit('close')">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-black/50" />
      <DialogContent class="fixed inset-x-3 top-[10vh] z-50 mx-auto max-w-md bg-bg text-fg">
        <div class="flex items-start justify-between gap-4 bg-band px-5 py-4 text-band-fg">
          <div class="min-w-0">
            <DialogTitle class="wide text-lg font-extrabold">Which stop is this?</DialogTitle>
            <DialogDescription class="mt-0.5 text-sm break-words text-band-muted">ORCA calls it “{{ location?.stopLabel || location?.rawLocation }}”.</DialogDescription>
          </div>
          <DialogClose class="btn size-8 shrink-0 p-0 text-band-muted hover:text-band-fg" aria-label="Close"><IconX class="size-5" /></DialogClose>
        </div>
        <div class="border-2 border-t-0 border-frame p-4">
          <label class="relative block">
            <IconSearch class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input v-model="query" type="search" class="field pl-9" placeholder="Search for a stop or station" aria-label="Search for a stop" />
          </label>
          <ul class="mt-3 max-h-72 overflow-y-auto border-t-2 border-frame">
            <li v-for="{ stop } in results" :key="stop.id" class="border-b border-line">
              <button type="button" class="w-full px-2 py-2.5 text-left hover:bg-soft" @click="choose(stop)">
                <span class="block font-bold">{{ stop.name }}</span>
                <span class="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted">
                  <RouteBullet v-for="route in stop.routes.slice(0, 6)" :key="route.id" :bullet="bulletFor(route, route.label, routeColor(route, route.label))" size="sm" />
                  <span class="ml-1">{{ session.transit?.agencies.get(stop.agency) }}</span>
                </span>
              </button>
            </li>
            <li v-if="query.length >= 2 && !results.length" class="px-3 py-6 text-center text-sm text-muted">No stops found. Try fewer words, like a street name.</li>
          </ul>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
