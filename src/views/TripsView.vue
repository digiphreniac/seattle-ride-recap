<script setup lang="ts">
import { IconDownload, IconSearch } from '@tabler/icons-vue'
import { computed, ref, watch } from 'vue'
import EmptyState from '../components/ui/EmptyState.vue'
import RouteBullet from '../components/ui/RouteBullet.vue'
import Section from '../components/ui/Section.vue'
import { useInsights } from '../composables/useInsights'
import { bulletFor } from '../lib/bullets'
import { formatCurrency, formatDateKey, formatNumber } from '../lib/format'
import { normalizeSearchText } from '../lib/orca/location'
import type { Ride } from '../lib/stats'

const PAGE_SIZE = 50
const KIND_LABELS: Record<Ride['kind'], string> = { boarding: 'Ride', transfer: 'Transfer', load: 'Reload', other: 'Other' }

const { rides } = useInsights()
const query = ref('')
const shown = ref(PAGE_SIZE)

const newestFirst = computed(() => [...rides.value].reverse())
const filtered = computed(() => {
  const text = normalizeSearchText(query.value)
  if (!text) return newestFirst.value
  return newestFirst.value.filter((ride) =>
    normalizeSearchText([ride.rawLocation, ride.stop?.name, ride.routeLabel, ride.agency, ride.activity, ride.dateKey].join(' ')).includes(text),
  )
})
watch(query, () => (shown.value = PAGE_SIZE))

const placeOf = (ride: Ride) => (ride.kind === 'load' ? 'Card reload' : (ride.stop?.name ?? (ride.stopLabel || ride.rawLocation || '—')))
const bulletOf = (ride: Ride) => (ride.routeLabel && ride.kind !== 'load' ? bulletFor(ride.route, ride.routeLabel, ride.color) : null)

/** Download the rows in view in ORCA's own CSV format. */
function exportCsv() {
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`
  const money = (value: number | null, signed: boolean) =>
    value == null ? '' : `${value < 0 ? '-' : signed ? '+' : ''}$${Math.abs(value).toFixed(2)}`
  const lines = [['Date', 'Time', 'Location', 'Agency', 'Activity', '+/-', 'Balance'].map(quote).join(',')]
  for (const ride of [...filtered.value].reverse()) {
    const [year, month, day] = ride.dateKey.split('-').map(Number)
    const row = [`${month}/${day}/${year}`, ride.timeLabel, ride.rawLocation, ride.agency, ride.activity, money(ride.amount, true), money(ride.balance, false)]
    lines.push(row.map(quote).join(','))
  }
  const url = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: 'orca-trips.csv' })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<template>
  <Section title="Every trip" :note="`${formatNumber(filtered.length)} transactions, newest first`">
    <template #actions>
      <button type="button" class="btn-primary px-3 py-1.5 text-xs" :disabled="!filtered.length" @click="exportCsv"><IconDownload class="size-3.5" /> Download</button>
    </template>

    <label class="relative mb-4 block">
      <IconSearch class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
      <input v-model="query" type="search" class="field py-2.5 pl-9" placeholder="Search stops, routes or dates" aria-label="Search trips" />
    </label>

    <template v-if="filtered.length">
      <!-- Phones: one row per trip -->
      <ul class="border-t-2 border-frame sm:hidden">
        <li v-for="ride in filtered.slice(0, shown)" :key="ride.id" class="flex items-center gap-3 border-b border-line py-2.5">
          <RouteBullet v-if="bulletOf(ride)" :bullet="bulletOf(ride)!" />
          <span v-else class="flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-line text-xs font-black text-muted">$</span>
          <div class="min-w-0 flex-1">
            <p class="truncate font-semibold">{{ placeOf(ride) }}</p>
            <p class="truncate text-xs text-muted">{{ formatDateKey(ride.dateKey) }} · {{ ride.timeLabel }} · {{ KIND_LABELS[ride.kind] }}</p>
          </div>
          <span class="narrow num shrink-0 text-lg font-extrabold" :class="(ride.amount ?? 0) > 0 ? 'text-good' : ''">{{ ride.amount == null ? '' : formatCurrency(ride.amount) }}</span>
        </li>
      </ul>

      <!-- Larger screens: table -->
      <div class="hidden overflow-x-auto sm:block">
        <table class="w-full text-left text-sm">
          <thead>
            <tr class="border-y-2 border-frame">
              <th class="label py-2 pr-3">Date</th>
              <th class="label py-2 pr-3">Route</th>
              <th class="label py-2 pr-3">Place</th>
              <th class="label py-2 pr-3">Activity</th>
              <th class="label py-2 pr-3 text-right">Amount</th>
              <th class="label py-2 text-right">Balance</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ride in filtered.slice(0, shown)" :key="ride.id" class="border-b border-line hover:bg-soft">
              <td class="py-2 pr-3 whitespace-nowrap"><span class="num font-semibold">{{ formatDateKey(ride.dateKey) }}</span> <span class="text-muted">{{ ride.timeLabel }}</span></td>
              <td class="py-2 pr-3"><RouteBullet v-if="bulletOf(ride)" :bullet="bulletOf(ride)!" size="sm" /></td>
              <td class="py-2 pr-3 font-semibold" :title="ride.rawLocation">{{ placeOf(ride) }}</td>
              <td class="py-2 pr-3 text-muted">{{ KIND_LABELS[ride.kind] }}</td>
              <td class="num py-2 pr-3 text-right font-bold" :class="(ride.amount ?? 0) > 0 ? 'text-good' : ''">{{ ride.amount == null ? '' : formatCurrency(ride.amount) }}</td>
              <td class="num py-2 text-right text-muted">{{ ride.balance == null ? '' : formatCurrency(ride.balance) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="filtered.length > shown" class="mt-4 flex justify-center">
        <button type="button" class="btn-quiet" @click="shown += PAGE_SIZE * 2">Show more trips</button>
      </div>
    </template>
    <EmptyState v-else title="No trips match" body="Try a different search or a wider date range." />
  </Section>
</template>
