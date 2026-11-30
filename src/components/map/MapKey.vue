<script setup lang="ts">
import { IconFocus2, IconInfoCircle } from '@tabler/icons-vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger, SwitchRoot, SwitchThumb } from 'reka-ui'
import Segmented from '../ui/Segmented.vue'
import { ROUTES_MODES, type RoutesMode } from './mapStyles'

/** What the map's marks mean, plus the one map setting: how much of each route to draw. */
defineProps<{ replay?: boolean }>()
const routesMode = defineModel<RoutesMode>('routesMode', { required: true })
const routeNumbers = defineModel<boolean>('routeNumbers', { required: true })
/** Replay only. */
const stopNames = defineModel<boolean>('stopNames', { default: true })
</script>

<template>
  <PopoverRoot>
    <PopoverTrigger class="btn min-h-10 bg-band px-3 text-xs text-band-fg hover:bg-band-2" aria-label="Map key">
      <IconInfoCircle class="size-3.5" /> Key
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent align="start" :side-offset="8" class="panel z-30 w-[min(20rem,calc(100vw-2rem))] space-y-4 p-4">
        <ul class="space-y-2.5 text-sm">
          <li class="flex items-center gap-3">
            <svg width="44" height="16" class="shrink-0 text-fg" aria-hidden="true">
              <circle cx="5" cy="8" r="2.5" fill="currentColor" /><circle cx="17" cy="8" r="4" fill="currentColor" /><circle cx="34" cy="8" r="6" fill="currentColor" />
            </svg>
            <span>Stops you tapped at: 1 · 2–9 · 10+ rides</span>
          </li>
          <li class="flex items-center gap-3">
            <svg width="44" height="16" class="shrink-0 text-fg" aria-hidden="true"><circle cx="22" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="2" /></svg>
            <span>Rail station</span>
          </li>
          <li class="flex items-center gap-3">
            <svg width="44" height="16" class="shrink-0 text-muted" aria-hidden="true">
              <line x1="2" y1="8" x2="6" y2="8" stroke="currentColor" stroke-width="3" opacity="0.15" />
              <line x1="6" y1="8" x2="10" y2="8" stroke="currentColor" stroke-width="3" opacity="0.4" />
              <line x1="10" y1="8" x2="14" y2="8" stroke="currentColor" stroke-width="3" opacity="0.7" />
              <line x1="14" y1="8" x2="30" y2="8" stroke="currentColor" stroke-width="3" />
              <line x1="30" y1="8" x2="34" y2="8" stroke="currentColor" stroke-width="3" opacity="0.7" />
              <line x1="34" y1="8" x2="38" y2="8" stroke="currentColor" stroke-width="3" opacity="0.4" />
              <line x1="38" y1="8" x2="42" y2="8" stroke="currentColor" stroke-width="3" opacity="0.15" />
            </svg>
            <span>A route between the stops where you tapped on, fading where we can't tell how far you went</span>
          </li>
          <li v-if="replay" class="flex items-center gap-3">
            <span class="flex w-11 shrink-0 items-center gap-1.5 text-fg" aria-hidden="true">
              <IconFocus2 :size="18" stroke="1.75" class="shrink-0" />
              <span class="h-2.5 flex-1 rounded-[1.5px] bg-fg" />
            </span>
            <span>Target and dark name tag: this ride</span>
          </li>
          <li v-if="replay" class="flex items-center gap-3">
            <svg width="44" height="16" class="shrink-0 text-[#767676] dark:text-[#8A8A8A]" aria-hidden="true"><circle cx="22" cy="8" r="4" fill="currentColor" /></svg>
            <span>Gray: not in the last 30 days</span>
          </li>
        </ul>
        <div class="space-y-1.5 border-t-2 border-frame pt-3">
          <p class="label">Route lines</p>
          <Segmented v-model="routesMode" :options="ROUTES_MODES" label="Route lines" />
        </div>
        <label class="flex items-center justify-between gap-3">
          <span class="text-sm font-bold">Route numbers on lines</span>
          <SwitchRoot v-model="routeNumbers" aria-label="Route numbers on lines" class="relative h-6 w-11 shrink-0 rounded-full bg-line transition-colors data-[state=checked]:bg-fg">
            <SwitchThumb class="block size-5 translate-x-0.5 rounded-full bg-bg transition-transform data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-hi" />
          </SwitchRoot>
        </label>
        <label v-if="replay" class="flex items-center justify-between gap-3">
          <span class="text-sm font-bold">Stop names during replay</span>
          <SwitchRoot v-model="stopNames" aria-label="Stop names during replay" class="relative h-6 w-11 shrink-0 rounded-full bg-line transition-colors data-[state=checked]:bg-fg">
            <SwitchThumb class="block size-5 translate-x-0.5 rounded-full bg-bg transition-transform data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-hi" />
          </SwitchRoot>
        </label>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
