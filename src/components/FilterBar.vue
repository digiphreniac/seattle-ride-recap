<script setup lang="ts">
import { IconAdjustmentsHorizontal, IconX } from '@tabler/icons-vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed } from 'vue'
import { ACTIVITY_LABELS, useSession, type ActivityFilter, type DatePreset } from '../stores/session'
import Segmented from './ui/Segmented.vue'

const session = useSession()

const preset = computed<DatePreset | null>({
  get: () => session.activePreset,
  set: (value) => value && session.applyPreset(value),
})
const extraFilters = computed(() => (session.agency !== 'all' ? 1 : 0) + (session.activity !== 'all' ? 1 : 0) + (session.activePreset ? 0 : 1))
const activities = Object.entries(ACTIVITY_LABELS) as Array<[ActivityFilter, string]>
</script>

<!-- Sits on the dark second band. Presets scroll sideways on narrow screens. -->
<template>
  <div class="flex items-center gap-1.5">
    <Segmented v-model="preset" class="min-w-0" :options="session.presetOptions.map((p) => ({ value: p.id, label: p.label, disabled: p.disabled, reason: p.reason }))" label="Date range" tone="band" />

    <PopoverRoot>
      <PopoverTrigger class="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-bold text-band-muted hover:text-band-fg">
        <IconAdjustmentsHorizontal class="size-3.5" />
        <span class="sr-only sm:not-sr-only">Filters</span>
        <span v-if="extraFilters" class="num rounded-full bg-hi px-1.5 text-[10px] leading-4 text-hi-fg">{{ extraFilters }}</span>
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent align="end" :side-offset="10" class="panel z-30 w-[min(22rem,calc(100vw-2rem))] space-y-4 p-4">
          <p class="label">Filter your trips</p>
          <div class="grid grid-cols-2 gap-3">
            <label class="space-y-1">
              <span class="text-xs font-bold">From</span>
              <input v-model="session.startDate" type="date" class="field" :min="session.firstDate" :max="session.endDate || session.lastDate" />
            </label>
            <label class="space-y-1">
              <span class="text-xs font-bold">To</span>
              <input v-model="session.endDate" type="date" class="field" :min="session.startDate || session.firstDate" :max="session.lastDate" />
            </label>
          </div>
          <label v-if="session.agencies.length > 1" class="block space-y-1">
            <span class="text-xs font-bold">Agency</span>
            <select v-model="session.agency" class="field">
              <option value="all">All agencies</option>
              <option v-for="agency in session.agencies" :key="agency" :value="agency">{{ agency }}</option>
            </select>
          </label>
          <label class="block space-y-1">
            <span class="text-xs font-bold">Activity</span>
            <select v-model="session.activity" class="field">
              <option v-for="[value, label] in activities" :key="value" :value="value">{{ label }}</option>
            </select>
          </label>
          <button v-if="session.filtersChanged" type="button" class="btn-quiet w-full" @click="session.resetFilters()">Reset filters</button>
        </PopoverContent>
      </PopoverPortal>
    </PopoverRoot>

    <button
      v-if="session.filtersChanged"
      type="button"
      class="hidden shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[13px] font-bold text-band-muted hover:text-band-fg sm:flex"
      @click="session.resetFilters()"
    >
      <IconX class="size-3.5" /> Reset
    </button>
  </div>
</template>
