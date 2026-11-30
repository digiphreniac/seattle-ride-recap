<script setup lang="ts">
import { IconChevronDown, IconExternalLink } from '@tabler/icons-vue'
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from 'reka-ui'
import { computed, ref } from 'vue'
import { plural } from '../lib/format'
import { useSession, type UnplacedLocation } from '../stores/session'
import StopPickerDialog from './StopPickerDialog.vue'

/**
 * A thin strip under the map, only when some places couldn't be matched to a stop: it explains the
 * missing dots and lets the rider fix them. (Rides where ORCA logged only the line have nothing to
 * fix; they're a Riding habits tile instead.)
 */
const session = useSession()
const picking = ref<UnplacedLocation | null>(null)
const rideCount = computed(() => session.unplaced.reduce((sum, item) => sum + item.count, 0))
const fixable = computed(() => session.unplaced.length > 0)
const summary = computed(() => (rideCount.value ? `${plural(rideCount.value, 'ride')} ${rideCount.value === 1 ? "isn't" : "aren't"} on the map` : ''))

const ISSUES_URL = 'https://github.com/digiphreniac/seattle-orca-card-analyzer/issues/new'

/** Opens a pre-filled GitHub issue with only the place names, never ride history. */
const reportHref = computed(() => {
  const lines = session.unplaced.map((item) => `- \`${item.rawLocation}\` (${item.agency})`)
  const body = `These ORCA place names couldn't be matched to a stop:\n\n${lines.join('\n')}\n\nIf you know which stop any of these is, add it here.\n`
  const params = new URLSearchParams({ title: 'Places that could not be matched', body, labels: 'unmatched-location' })
  return `${ISSUES_URL}?${params}`
})
</script>

<template>
  <CollapsibleRoot v-if="summary" v-slot="{ open }" class="border-2 border-frame">
    <CollapsibleTrigger class="flex min-h-11 w-full items-center gap-3 text-left hover:bg-soft">
      <span class="flex w-9 shrink-0 items-center justify-center self-stretch text-lg font-black" :class="fixable ? 'bg-hi text-hi-fg' : 'bg-soft text-muted'" aria-hidden="true">!</span>
      <span class="min-w-0 flex-1 py-2 text-sm">
        <span class="font-bold">{{ summary }}</span>
        <span class="text-muted"> · still counted in your totals</span>
      </span>
      <span v-if="fixable" class="label shrink-0">Fix</span>
      <IconChevronDown class="mr-3 size-4 shrink-0 transition-transform" :class="open ? 'rotate-180' : ''" />
    </CollapsibleTrigger>
    <CollapsibleContent class="border-t-2 border-frame px-4 pt-3 pb-4 sm:pl-12">
      <template v-if="fixable">
        <p class="text-sm">Your ORCA history describes these places in a way we couldn't match to a stop. If you know where it is, choose the stop and we'll remember it.</p>
        <ul class="mt-3 border-t-2 border-frame">
          <li v-for="item in session.unplaced" :key="item.key" class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line py-2.5">
            <div class="min-w-0 flex-1">
              <p class="truncate font-bold">{{ item.stopLabel || item.rawLocation }}</p>
              <p class="text-xs text-muted">{{ [item.routeLabel, plural(item.count, 'ride')].filter(Boolean).join(' · ') }}</p>
            </div>
            <button type="button" class="btn-primary px-3 py-1.5 text-xs" @click="picking = item">Choose the stop</button>
          </li>
        </ul>
        <div class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
          <a :href="reportHref" target="_blank" rel="noreferrer" class="btn-quiet px-3 py-1.5 text-xs">Report these on GitHub <IconExternalLink class="size-3.5" /></a>
          <span class="text-xs text-muted">Sends only the place names above, never your ride history. Needs a free GitHub account.</span>
        </div>
      </template>
    </CollapsibleContent>
    <StopPickerDialog :location="picking" @close="picking = null" />
  </CollapsibleRoot>
</template>
