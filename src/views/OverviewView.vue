<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Bar } from 'vue-chartjs'
import { cartesianOptions, peakColors, useChartTheme } from '../components/charts/chartTheme'
import MapKey from '../components/map/MapKey.vue'
import RideMap from '../components/map/RideMap.vue'
import LineDiagrams from '../components/LineDiagrams.vue'
import PassSavingsCard from '../components/PassSavingsCard.vue'
import UnplacedNotice from '../components/UnplacedNotice.vue'
import EmptyState from '../components/ui/EmptyState.vue'
import InfoTip from '../components/ui/InfoTip.vue'
import Pager from '../components/ui/Pager.vue'
import RankList from '../components/ui/RankList.vue'
import RouteBullet from '../components/ui/RouteBullet.vue'
import Segmented from '../components/ui/Segmented.vue'
import Section from '../components/ui/Section.vue'
import StatStrip from '../components/ui/StatStrip.vue'
import { useInsights } from '../composables/useInsights'
import { useMapPrefs } from '../composables/useMapPrefs'
import { useRedrawOnReturn } from '../composables/useRedrawOnReturn'
import { bulletFor } from '../lib/bullets'
import { formatCurrency, formatCurrencyRound, formatDateKey, formatHour, formatNumber, formatPercent, plural } from '../lib/format'
import { busiestDay, daysInRange, isBoarding, longestStreak } from '../lib/stats'
import { readPreference, writePreference } from '../lib/storage'
import { useSession } from '../stores/session'

const session = useSession()
const { rides, summary, routes, stops, transfers, savings, hours, headline } = useInsights()
const { routesMode, routeNumbers } = useMapPrefs()
const theme = useChartTheme()
const redraw = useRedrawOnReturn()
const focusedRoute = ref<string | null>(null)
const selectedStop = ref<string | null>(null)
const mapEl = ref<HTMLElement | null>(null)

// ---- One panel: the geographic map or up to four line diagrams ----

type PanelView = 'map' | 'lines'
const view = ref<PanelView>(readPreference('overview-view', 'map', ['map', 'lines']))
watch(view, (value) => writePreference('overview-view', value))
/** Set when "Show on map" came from the Lines view, so the map offers a way back. */
const cameFromLines = ref(false)

const MAX_LINES = 4
const ridden = computed(() => routes.value.filter((route) => route.route))

/** The rider's own picks (remembered in this browser), or null for "my top 4". */
const LINES_KEY = 'orca:overview-lines'
function readPicks(): string[] | null {
  try {
    const value = JSON.parse(localStorage.getItem(LINES_KEY) ?? 'null')
    return Array.isArray(value) ? value.filter((key) => typeof key === 'string') : null
  } catch {
    return null
  }
}
const picks = ref<string[] | null>(readPicks())
watch(picks, (value) => {
  try {
    if (value) localStorage.setItem(LINES_KEY, JSON.stringify(value))
    else localStorage.removeItem(LINES_KEY)
  } catch {
    // Not remembered; fine.
  }
})

/** The lines shown: the rider's picks still in these dates, topped up with their most-ridden routes. */
const shownLines = computed(() => {
  const available = new Set(ridden.value.map((route) => route.key))
  const keys = (picks.value ?? []).filter((key) => available.has(key)).slice(0, MAX_LINES)
  for (const route of ridden.value) {
    if (keys.length >= MAX_LINES) break
    if (!keys.includes(route.key)) keys.push(route.key)
  }
  return keys
})

function pickLine(row: number, key: string) {
  const keys = [...shownLines.value]
  const existing = keys.indexOf(key)
  if (existing >= 0) [keys[existing], keys[row]] = [keys[row], keys[existing]]
  else keys[row] = key
  picks.value = keys
}

function showOnMap(key: string) {
  focusedRoute.value = key
  cameFromLines.value = true
  view.value = 'map'
}

function backToLines() {
  cameFromLines.value = false
  view.value = 'lines'
}

/** Busiest stops and transfers show 4 at a time; the header arrows page through the rest. */
const PAGE = 4
const stopPage = ref(0)
const transferPage = ref(0)
const page = <T,>(items: T[], n: number) => items.slice(n * PAGE, n * PAGE + PAGE)

const fitKey = computed(() => `${session.startDate}|${session.endDate}|${session.agency}|${session.activity}|${session.files.length}`)
// New dates or files start the lists back at the top.
watch(fitKey, () => {
  stopPage.value = 0
  transferPage.value = 0
})

/** Each stat box leads to where that number is explained. */
const stats = computed(() => [
  {
    label: 'Rides',
    value: formatNumber(summary.value.rides),
    detail: `${formatNumber(summary.value.perWeek)} a week`,
    hint: 'Boardings in the selected dates. Transfers are counted separately.',
    go: () => (location.hash = '#/trips'),
    goLabel: 'See your trips',
  },
  {
    label: 'Spent on fares',
    // Whole dollars from $1,000 up, so the number fits its box; the exact amount is in the tip.
    value: summary.value.spent >= 1000 ? formatCurrencyRound(summary.value.spent) : formatCurrency(summary.value.spent).replace(/\.00$/, ''),
    detail: `${formatCurrency(summary.value.averageFare)} a ride`,
    hint: `Fares taken from your card${summary.value.spent >= 1000 ? `, ${formatCurrency(summary.value.spent)} exactly` : ''}. Card reloads aren't counted as spending.`,
    go: () => costEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    goLabel: 'See what it costs',
  },
  {
    label: 'Stops',
    value: formatNumber(summary.value.stops),
    detail: plural(summary.value.agencies, 'agency', 'agencies'),
    hint: 'Different stops and stations you boarded at.',
    go: () => openPanel('map'),
    goLabel: 'See them on the map',
  },
  {
    label: 'Routes',
    value: formatNumber(summary.value.routes),
    detail: `${formatPercent(summary.value.transferShare)} transfers`,
    hint: 'Different routes you rode.',
    go: () => openPanel('lines'),
    goLabel: 'See your lines',
  },
])

const whereEl = ref<HTMLElement | null>(null)
const costEl = ref<HTMLElement | null>(null)

/** Switch the panel and bring it into view. */
function openPanel(next: PanelView) {
  view.value = next
  cameFromLines.value = false
  if (next === 'map') focusedRoute.value = null
  whereEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const stopItems = computed(() =>
  stops.value.map((item) => ({
    key: item.stop.id,
    label: item.stop.name,
    count: item.count,
    color: item.color,
    bullets: item.routes.slice(0, 5).map((route) => bulletFor(route.route, route.label, route.color)),
  })),
)
const transferItems = computed(() =>
  transfers.value.map((item) => ({
    key: item.key,
    label: `${item.from.label} → ${item.to.label}`,
    count: item.count,
    color: item.to.color,
    bullets: [bulletFor(item.from.route, item.from.label, item.from.color), bulletFor(item.to.route, item.to.label, item.to.color)],
  })),
)

const hourChart = computed(() => ({
  data: {
    labels: Array.from({ length: 24 }, (_, hour) => formatHour(hour)),
    datasets: [{ data: hours.value, backgroundColor: peakColors(hours.value, theme.value), borderWidth: 0, maxBarThickness: 22 }],
  },
  options: cartesianOptions<'bar'>(theme.value, { xMaxTicks: 6 }),
}))

/** Line for rail and branded lines (RapidRide, Swift, Link), route for ordinary buses. */
const headlineWord = computed(() => {
  const route = headline.value?.route
  if (!route) return 'line'
  return (route.route && route.route.type !== 3) || /line$/i.test(route.label) || /swift|stride/i.test(route.label) ? 'line' : 'route'
})

/** The pass card shows only when there are months to compare. */
const showPass = computed(() => Boolean(savings.value?.months.length))
const costTiles = computed(() => [
  { label: 'A ride', value: formatCurrency(summary.value.averageFare), detail: 'on average' },
  monthTile.value,
])

/** What a month costs you: the average of your actual months (as in the pass card), else your daily pace × a month. */
const monthTile = computed(() => {
  const months = savings.value?.months ?? []
  if (months.length) {
    const average = months.reduce((sum, month) => sum + month.fares, 0) / months.length
    return { label: 'A month', value: `≈ ${formatCurrencyRound(average)}`, detail: `average of ${plural(months.length, 'month')}` }
  }
  return { label: 'A month', value: `≈ ${formatCurrencyRound(summary.value.spendPerDay * 30.4375)}`, detail: 'at your pace' }
})


const numbers = computed<Array<{ label: string; value: string; detail?: string; hint?: string }>>(() => [
  { label: 'Rides on a riding day', value: formatNumber(summary.value.perRidingDay) },
  {
    label: 'Days you rode',
    value: `${formatNumber(summary.value.ridingDays)} of ${formatNumber(summary.value.days)}`,
    detail: formatPercent(summary.value.days ? summary.value.ridingDays / summary.value.days : 0),
  },
  ...extraNumbers.value,
  ...(session.noStopRecorded
    ? [
        {
          label: 'Rides without a stop',
          value: formatNumber(session.noStopRecorded),
          detail: 'not on the map',
          hint: "Some ORCA readers (on Link and RapidRide platforms and some buses) log only the line, not the stop. These rides still count in your totals; there's nothing to fix.",
        },
      ]
    : []),
])

/** Streak and busiest day follow the filters; "riding since" describes the whole file. */
const extraNumbers = computed(() => {
  const items: Array<{ label: string; value: string; detail?: string }> = []
  const streak = longestStreak(rides.value)
  if (streak.days) {
    items.push({
      label: 'Longest streak',
      value: plural(streak.days, 'day'),
      detail: streak.days > 1 ? `${formatDateKey(streak.start, 'short')} – ${formatDateKey(streak.end)}` : formatDateKey(streak.start),
    })
  }
  const busiest = busiestDay(rides.value)
  if (busiest) {
    items.push({ label: 'Busiest day', value: plural(busiest.count, 'ride'), detail: formatDateKey(busiest.dateKey, 'weekday') })
  }
  const first = session.rides.find(isBoarding)
  if (first) items.push({ label: 'Riding since', value: formatDateKey(first.dateKey), detail: timeSince(first.dateKey, session.lastDate) })
  return items
})

/** "3 weeks", "8 months", "2 years" between two date keys, for "Riding since". */
function timeSince(fromKey: string, toKey: string) {
  const days = daysInRange(fromKey, toKey) - 1
  if (days < 14) return plural(Math.max(days, 1), 'day')
  if (days < 61) return plural(Math.round(days / 7), 'week')
  if (days < 730) return plural(Math.round(days / 30.44), 'month')
  return `${formatNumber(Math.floor((days / 365.25) * 2) / 2)} years`
}

function selectStop(id: string) {
  selectedStop.value = id
  view.value = 'map'
  // Beside the map on wide screens; below it otherwise, so bring it into view.
  if (!matchMedia('(min-width: 1024px)').matches) mapEl.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}
</script>

<template>
  <div class="space-y-10">
    <div>
      <!-- "Your top line" departure sign -->
      <div v-if="headline" class="grid grid-cols-[auto_1fr] items-center gap-4 bg-band px-5 py-5 text-band-fg sm:gap-6 sm:px-7 sm:py-6">
        <span class="flex size-12 items-center justify-center bg-hi text-3xl font-black text-hi-fg sm:size-16 sm:text-4xl" aria-hidden="true">→</span>
        <div class="min-w-0">
          <h1 class="wide flex flex-wrap items-center gap-x-3 gap-y-1 text-[26px] leading-tight font-extrabold tracking-tight sm:text-[40px]">
            Your top {{ headlineWord }} is the
            <span class="inline-flex items-center gap-2.5"><RouteBullet :bullet="headline.bullet" size="lg" />{{ headline.route.label }}</span>
          </h1>
          <p class="mt-1.5 text-[15px] text-band-muted">
            {{ formatNumber(headline.route.count) }} of your {{ plural(summary.rides, 'ride') }}<template v-if="headline.stop">, most often from {{ headline.stop }}</template>, usually around
            {{ formatHour(headline.peakHour) }}.
          </p>
        </div>
      </div>
      <StatStrip :stats="stats" class="border-t-0" />
    </div>

    <!--
      Three bands, one per question: where you ride, what it costs, when you ride. Each band pairs a
      main item with the list or figures that explain it, and both sides stretch to the same height,
      so the page stays balanced whatever the data.
    -->
    <div class="space-y-6">
      <div class="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-8">
        <section ref="whereEl" class="flex min-w-0 scroll-mt-32 flex-col" aria-labelledby="where-title">
          <header class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 id="where-title" class="text-[13px] font-extrabold tracking-[0.12em] uppercase">Where you ride</h2>
            <span class="h-0.5 min-w-8 flex-1 bg-fg" />
            <button v-if="view === 'lines' && picks" type="button" class="text-xs font-bold underline underline-offset-2" @click="picks = null">Reset to my top {{ MAX_LINES }}</button>
            <Segmented v-model="view" :options="[{ value: 'map', label: 'Map' }, { value: 'lines', label: 'Lines' }]" label="Map or line diagrams" />
          </header>
          <div ref="mapEl" class="h-[min(62vh,500px)] min-h-72 border-2 border-frame lg:h-auto lg:min-h-[460px] lg:flex-1">
            <RideMap
              v-if="view === 'map'"
              class="h-full"
              :stops="stops"
              :routes-mode="routesMode"
              :route-numbers="routeNumbers"
              :focused-route-key="focusedRoute"
              :selected-stop-id="selectedStop"
              :fit-key="fitKey"
              @select-stop="selectedStop = $event"
              @focus-route="focusedRoute = $event"
            >
              <div class="absolute top-3 left-3 z-10 flex flex-wrap gap-2">
                <MapKey v-model:routes-mode="routesMode" v-model:route-numbers="routeNumbers" />
                <button v-if="cameFromLines" type="button" class="btn min-h-10 bg-band px-3 text-xs text-band-fg hover:bg-band-2" @click="backToLines">← Back to lines</button>
                <button v-if="focusedRoute" type="button" class="btn-hi min-h-10 px-3 text-xs" @click="focusedRoute = null; cameFromLines = false">Show all</button>
              </div>
            </RideMap>
            <template v-else>
              <LineDiagrams v-if="shownLines.length" :routes="ridden" :shown="shownLines" :focused-key="focusedRoute" @pick="pickLine" @show-on-map="showOnMap" />
              <EmptyState v-else title="No routes in these dates" body="Try a wider date range." />
            </template>
          </div>
        </section>

        <div class="min-w-0 space-y-10 md:grid md:grid-cols-2 md:gap-10 md:space-y-0 lg:block lg:space-y-10">
          <Section title="Busiest stops">
            <template #actions><Pager v-model="stopPage" :total="stopItems.length" :size="PAGE" noun="stops" /></template>
            <RankList
              v-if="stopItems.length"
              :items="page(stopItems, stopPage)"
              :start="stopPage * PAGE"
              :max="stopItems[0]?.count"
              :rows="stopItems.length > PAGE ? PAGE : 0"
              unit="rides"
              :limit="PAGE"
              :active-key="selectedStop"
              @select="selectStop"
            />
            <EmptyState v-else title="No stops on the map yet" body="Try a wider date range." />
          </Section>
          <Section title="Common transfers">
            <template #actions><Pager v-model="transferPage" :total="transferItems.length" :size="PAGE" noun="transfers" /></template>
            <RankList
              v-if="transferItems.length"
              :items="page(transferItems, transferPage)"
              :start="transferPage * PAGE"
              :max="transferItems[0]?.count"
              :rows="transferItems.length > PAGE ? PAGE : 0"
              unit="times"
              :limit="PAGE"
            />
            <p v-else class="text-sm text-muted">Every trip in these dates was a single route.</p>
          </Section>
        </div>
      </div>
      <UnplacedNotice />
    </div>

    <section ref="costEl" class="scroll-mt-32" aria-labelledby="cost-title">
      <header class="mb-4 flex items-center gap-x-3">
        <h2 id="cost-title" class="text-[13px] font-extrabold tracking-[0.12em] uppercase">What it costs</h2>
        <span class="h-0.5 min-w-8 flex-1 bg-fg" />
      </header>
      <div class="grid gap-6 lg:gap-8" :class="showPass ? 'lg:grid-cols-[minmax(0,1fr)_340px]' : ''">
        <PassSavingsCard v-if="showPass && savings" :savings="savings" class="h-full" />
        <dl class="grid border-t-2 border-frame" :class="showPass ? 'grid-cols-2 self-start lg:grid-cols-1' : 'grid-cols-2 sm:grid-cols-3'">
          <div v-for="item in costTiles" :key="item.label" class="border-b border-line py-3 pr-3">
            <dt class="label">{{ item.label }}</dt>
            <dd class="narrow num mt-1 text-[26px] leading-none font-extrabold">{{ item.value }}</dd>
            <dd class="mt-1 text-xs text-muted">{{ item.detail }}</dd>
          </div>
        </dl>
      </div>
    </section>

    <section aria-labelledby="when-title">
      <header class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id="when-title" class="text-[13px] font-extrabold tracking-[0.12em] uppercase">When you ride</h2>
        <span class="h-0.5 min-w-8 flex-1 bg-fg" />
        <a href="#/patterns" class="text-xs font-bold underline underline-offset-2">See more patterns →</a>
      </header>
      <div class="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-8">
        <div class="flex min-w-0 flex-col">
          <p class="label mb-2 text-muted">When you board, by hour</p>
          <div :key="redraw" class="h-56 lg:h-auto lg:min-h-56 lg:flex-1"><Bar :data="hourChart.data" :options="hourChart.options" /></div>
        </div>
        <div class="min-w-0">
          <p class="label mb-2 text-muted">Riding habits</p>
          <dl class="grid grid-cols-2 border-t-2 border-frame sm:grid-cols-3 lg:grid-cols-2">
            <div v-for="item in numbers" :key="item.label" class="border-b border-line py-3 pr-3">
              <dt class="label flex items-center gap-1">{{ item.label }}<InfoTip v-if="item.hint" :text="item.hint" /></dt>
              <dd class="narrow num mt-1 text-[22px] leading-none font-extrabold">{{ item.value }}</dd>
              <dd v-if="item.detail" class="mt-1 text-xs text-muted">{{ item.detail }}</dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  </div>
</template>
