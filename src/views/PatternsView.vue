<script setup lang="ts">
import type { ChartData, ChartOptions } from 'chart.js'
import { IconChevronLeft, IconChevronRight, IconClock } from '@tabler/icons-vue'
import { computed, ref, watch } from 'vue'
import { Bar, Chart, Line } from 'vue-chartjs'
import { cartesianOptions, peakColors, tooltip, useChartTheme, type ChartTheme } from '../components/charts/chartTheme'
import EmptyState from '../components/ui/EmptyState.vue'
import Section from '../components/ui/Section.vue'
import Segmented from '../components/ui/Segmented.vue'
import { useInsights } from '../composables/useInsights'
import { useRedrawOnReturn } from '../composables/useRedrawOnReturn'
import { formatAxisDate, formatDateKey, formatHour, formatNumber } from '../lib/format'
import { byDayOfMonth, byWeekday, cumulativeByDay, dateFromKey, dateKeyOf, heatmap, monthlyByYear, MONTHS, weeks, WEEKDAYS } from '../lib/stats'
import { useSession } from '../stores/session'

const { rides, summary, hours } = useInsights()
const session = useSession()
const theme = useChartTheme()
const redraw = useRedrawOnReturn()
const mode = ref<'hour' | 'weekday' | null>('hour')
const HOURS = Array.from({ length: 24 }, (_, hour) => formatHour(hour))
const DAY_NAMES = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays']

/** Newest series in ink, older ones fading to gray, so "now vs. before" reads without a legend hunt. */
function seriesStyle(index: number, theme: ChartTheme) {
  const shades = theme.dark ? ['#f2f2f2', '#9a9a9a', '#6a6a6a', '#4a4a4a'] : ['#0d0d0d', '#7a7a7a', '#a9a9a9', '#cfcfcf']
  const color = shades[Math.min(index, shades.length - 1)]
  return { borderColor: color, backgroundColor: color, borderWidth: index === 0 ? 3 : 2, borderDash: index === 0 ? [] : [5, 4], pointRadius: index === 0 ? 3 : 2 }
}

const legend = (theme: ChartTheme) => ({ display: true, position: 'bottom' as const, labels: { color: theme.text, usePointStyle: true, boxWidth: 8, boxHeight: 8, font: { weight: 700 as const } } })

const bars = (labels: string[], values: number[], xMaxTicks?: number) => ({
  data: { labels, datasets: [{ data: values, backgroundColor: peakColors(values, theme.value), maxBarThickness: 30 }] } as ChartData<'bar'>,
  options: cartesianOptions<'bar'>(theme.value, { xMaxTicks }),
})

const when = computed(() => (mode.value === 'weekday' ? bars([...WEEKDAYS], byWeekday(rides.value)) : bars(HOURS, hours.value, 8)))
const peak = computed(() => {
  const days = byWeekday(rides.value)
  return { hour: formatHour(hours.value.indexOf(Math.max(...hours.value))), day: DAY_NAMES[days.indexOf(Math.max(...days))] }
})
const dayOfMonth = computed(() => bars(Array.from({ length: 31 }, (_, i) => String(i + 1)), byDayOfMonth(rides.value), 11))

const cumulative = computed(() => {
  const points = cumulativeByDay(rides.value, session.startDate, session.endDate)
  const multiYear = session.startDate.slice(0, 4) !== session.endDate.slice(0, 4)
  const options = cartesianOptions<'line'>(theme.value, { xMaxTicks: 6 })
  options.plugins!.tooltip = {
    ...tooltip(theme.value),
    callbacks: {
      title: (items) => formatDateKey(points[items[0].dataIndex]?.dateKey ?? ''),
      label: (item) => `${formatNumber(Number(item.raw))} rides so far`,
    },
  }
  return {
    data: {
      labels: points.map((p) => formatAxisDate(p.dateKey, multiYear)),
      datasets: [{ data: points.map((p) => p.total), borderColor: theme.value.ink, backgroundColor: theme.value.inkSoft, fill: true, stepped: 'after' as const, pointRadius: 0, pointHitRadius: 4, borderWidth: 2.5 }],
    } as ChartData<'line'>,
    options,
    count: points.length,
  }
})

const yearly = computed(() => {
  const series = monthlyByYear(rides.value).reverse()
  const options = cartesianOptions<'line'>(theme.value)
  options.plugins!.legend = { ...legend(theme.value), display: series.length > 1 }
  return {
    data: {
      labels: [...MONTHS],
      datasets: series.map((s, i) => ({ label: String(s.year), data: s.counts, cubicInterpolationMode: 'monotone' as const, ...seriesStyle(i, theme.value) })),
    } as ChartData<'line'>,
    options,
    count: series.length,
  }
})

const heat = computed(() => {
  const grid = heatmap(rides.value)
  const max = Math.max(1, ...grid.flat())
  const points = grid.flatMap((row, day) => row.map((v, hour) => ({ x: HOURS[hour], y: WEEKDAYS[day], v })))
  const ink = theme.value.dark ? '242,242,242' : '13,13,13'
  const empty = theme.value.dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'
  return {
    data: {
      datasets: [
        {
          data: points,
          backgroundColor: (ctx: { raw?: { v: number } }) => {
            const v = ctx.raw?.v ?? 0
            if (!v) return empty
            if (v === max) return theme.value.hi
            return `rgba(${ink},${0.18 + 0.82 * Math.pow(v / max, 0.7)})`
          },
          width: ({ chart }: { chart: { chartArea?: { width: number } } }) => (chart.chartArea?.width ?? 0) / 24 - 2,
          height: ({ chart }: { chart: { chartArea?: { height: number } } }) => (chart.chartArea?.height ?? 0) / 7 - 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltip(theme.value),
          callbacks: {
            title: () => '',
            label: (ctx: { raw: unknown }) => {
              const raw = ctx.raw as { x: string; y: string; v: number }
              return `${raw.y} ${raw.x}: ${raw.v} ride${raw.v === 1 ? '' : 's'}`
            },
          },
        },
      },
      scales: {
        x: { type: 'category', labels: HOURS, offset: true, grid: { display: false }, border: { display: false }, ticks: { color: theme.value.text, maxRotation: 0, autoSkipPadding: 10, font: { weight: 700 } } },
        y: { type: 'category', labels: [...WEEKDAYS], reverse: true, offset: true, grid: { display: false }, border: { display: false }, ticks: { color: theme.value.text, font: { weight: 700 } } },
      },
    } as unknown as ChartOptions<'matrix'>,
  }
})

// Week over week: four weeks at a time, newest first.
const allWeeks = computed(() => weeks(rides.value).reverse())
const page = ref(0)
watch(allWeeks, () => (page.value = 0))
const pageCount = computed(() => Math.max(1, Math.ceil(allWeeks.value.length / 4)))
const weekChart = computed(() => {
  const shown = allWeeks.value.slice(page.value * 4, page.value * 4 + 4)
  const options = cartesianOptions<'line'>(theme.value)
  options.plugins!.legend = legend(theme.value)
  return {
    data: {
      labels: [...WEEKDAYS],
      datasets: shown.map((week, i) => {
        const endDay = dateFromKey(week.start)
        endDay.setDate(endDay.getDate() + 6)
        return {
          // Include the year for weeks outside the year of your latest trip, so older weeks aren't ambiguous.
          label:
            week.start.slice(0, 4) === session.lastDate.slice(0, 4)
              ? `${formatDateKey(week.start, 'short')} – ${formatDateKey(dateKeyOf(endDay), 'short')}`
              : `${formatDateKey(week.start, 'short')} – ${formatDateKey(dateKeyOf(endDay))}`,
          // Days after your last trip haven't happened yet, so leave them blank instead of zero.
          data: week.counts.map((count, day) => {
            const date = dateFromKey(week.start)
            date.setDate(date.getDate() + day)
            return dateKeyOf(date) > session.lastDate ? null : count
          }),
          cubicInterpolationMode: 'monotone' as const,
          ...seriesStyle(i, theme.value),
        }
      }),
    } as ChartData<'line'>,
    options,
  }
})
</script>

<template>
  <div v-if="summary.rides" :key="redraw" class="space-y-10">
    <div class="grid grid-cols-[auto_1fr] items-center gap-4 bg-band px-5 py-5 text-band-fg sm:gap-6 sm:px-7">
      <span class="flex size-12 items-center justify-center bg-hi text-hi-fg sm:size-14" aria-hidden="true">
        <IconClock class="size-7" stroke="2.6" />
      </span>
      <h1 class="wide text-[24px] leading-tight font-extrabold tracking-tight sm:text-[34px]">
        You ride most around {{ peak.hour }}, and most on {{ peak.day }}.
      </h1>
    </div>

    <Section title="Busiest times">
      <template #actions>
        <Segmented v-model="mode" :options="[{ value: 'hour', label: 'By hour' }, { value: 'weekday', label: 'By day' }]" label="Group rides by" />
      </template>
      <div class="h-64"><Bar :data="when.data" :options="when.options" /></div>
    </Section>

    <Section title="Your week at a glance" note="Darker: more rides. Yellow: your busiest times.">
      <div class="h-64 sm:h-72"><Chart type="matrix" :data="heat.data as any" :options="heat.options" /></div>
    </Section>

    <div class="grid gap-10 lg:grid-cols-2">
      <Section title="Rides adding up" :note="`${formatNumber(summary.rides)} in total`">
        <div v-if="cumulative.count > 1" class="h-60"><Line :data="cumulative.data" :options="cumulative.options" /></div>
        <EmptyState v-else title="Not enough days yet" body="This fills in once you have rides on more than one day." />
      </Section>
      <Section title="Day of the month">
        <div class="h-60"><Bar :data="dayOfMonth.data" :options="dayOfMonth.options" /></div>
      </Section>
      <Section title="Month by month" :note="yearly.count > 1 ? 'Each line is a year' : undefined">
        <div class="h-64"><Line :data="yearly.data" :options="yearly.options" /></div>
      </Section>
      <Section title="Week over week">
        <template #actions>
          <button type="button" class="btn-quiet size-8 p-0" :disabled="page >= pageCount - 1" aria-label="Older weeks" @click="page += 1"><IconChevronLeft class="size-4" /></button>
          <button type="button" class="btn-quiet size-8 p-0" :disabled="page === 0" aria-label="Newer weeks" @click="page -= 1"><IconChevronRight class="size-4" /></button>
        </template>
        <div v-if="allWeeks.length > 1" class="h-64"><Line :data="weekChart.data" :options="weekChart.options" /></div>
        <EmptyState v-else title="Not enough weeks yet" body="Comparisons show up once you have at least two weeks of rides." />
      </Section>
    </div>
  </div>
  <EmptyState v-else title="No rides in these dates" body="Try a wider date range, or set Activity back to All activity." />
</template>
