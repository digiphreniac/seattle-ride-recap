<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { bulletFor, type Bullet } from '../lib/bullets'
import { formatNumber } from '../lib/format'
import { layoutLine } from '../lib/lineLayout'
import { isRide, type Ride, type RouteTotal } from '../lib/stats'
import type { Stop } from '../lib/transit-data'
import { useSession } from '../stores/session'
import RoutePicker from './RoutePicker.vue'

/**
 * Overview's "Lines" view: up to four ridden routes as line diagrams, like the strip maps above
 * train doors. Each draws the route's own stops as small ticks (rail stations as dots), the rider's
 * stops as rings sized by rides (area tracks rides), badges for any of the other shown lines that
 * stop there too, and the route's end stops at either end. No arrows: ORCA records only where you
 * tapped on, never which way you went.
 */
const props = defineProps<{
  /** Every ridden route (with a known route), most ridden first. */
  routes: RouteTotal[]
  /** Route keys to show, one per row. */
  shown: string[]
  focusedKey?: string | null
}>()
const emit = defineEmits<{ pick: [row: number, key: string]; showOnMap: [key: string] }>()
const session = useSession()

const RAIL_TYPES = new Set([0, 1, 2, 5, 7, 12])
/** Room at each end of the line for the end-stop names. */
const MARGIN = 24

const root = ref<HTMLElement | null>(null)
const width = ref(800)
let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(([entry]) => (width.value = entry.contentRect.width))
  if (root.value) observer.observe(root.value)
})
onBeforeUnmount(() => observer?.disconnect())
const narrow = computed(() => width.value < 480)
/** The diagram's own width: the panel minus each row's side padding (px-3, sm:px-4). */
const inner = computed(() => width.value - (width.value >= 640 ? 32 : 24))

/** Characters to pixels for 11 px bold condensed labels (a measured average). */
const textWidth = (text: string) => text.length * 6.2

function rows() {
  const index = session.transit
  const rides = session.visibleRides
  const totals = props.shown.map((key) => props.routes.find((route) => route.key === key)).filter((route): route is RouteTotal => Boolean(route?.route))
  const shownRouteIds = new Map(totals.map((total) => [total.route!.id, total]))
  const lineLength = Math.max(80, inner.value - 2 * MARGIN)

  return totals.map((total) => {
    const route = total.route!
    const rail = RAIL_TYPES.has(route.type)
    const routeStops = index?.stopsByRoute.get(route.id) ?? []
    const counts = new Map<string, { stop: Stop; count: number }>()
    for (const ride of rides as Ride[]) {
      if (!isRide(ride) || ride.routeKey !== total.key || !ride.stop) continue
      const entry = counts.get(ride.stop.id) ?? { stop: ride.stop, count: 0 }
      entry.count += 1
      counts.set(ride.stop.id, entry)
    }
    const visited = [...counts.values()]

    const { x, ticks, ends } = layoutLine({
      order: index?.routeOrder.get(route.id),
      routeStops,
      visited: visited.map((entry) => entry.stop),
      length: lineLength,
      margin: MARGIN,
      extent: 'route',
    })

    const max = Math.max(1, ...visited.map((entry) => entry.count))
    const stops = visited
      .map((entry) => ({
        ...entry,
        x: x(entry.stop),
        // 12–26 px, by the square root so the circle's area tracks rides.
        size: Math.round(12 + 14 * Math.sqrt(entry.count / max)),
        // Badges for the other shown lines that also serve this stop ("change for…").
        changes: entry.stop.routes.filter((other) => other.id !== route.id && shownRouteIds.has(other.id)).map((other) => {
          const t = shownRouteIds.get(other.id)!
          return bulletFor(t.route, t.label, t.color)
        }),
      }))
      .sort((a, b) => b.count - a.count)

    // Name the busiest stops (3, or 1 on phones), skipping any that would collide with one already named.
    const placed: Array<[number, number]> = []
    const labelled = new Set<string>()
    for (const stop of stops) {
      if (labelled.size >= (narrow.value ? 1 : 3)) break
      const text = `${truncate(stop.stop.name)} · ${formatNumber(stop.count)}`
      const half = textWidth(text) / 2
      const left = Math.max(0, Math.min(inner.value - 2 * half, stop.x - half))
      if (placed.some(([a, b]) => left < b + 8 && left + 2 * half > a - 8)) continue
      placed.push([left, left + 2 * half])
      labelled.add(stop.stop.id)
    }

    return {
      total,
      bullet: bulletFor(route, total.label, total.color),
      rail,
      color: total.color,
      ticks,
      stops: stops.map((stop) => ({ ...stop, label: labelled.has(stop.stop.id) ? `${truncate(stop.stop.name)} · ${formatNumber(stop.count)}` : null })),
      ends,
    }
  })
}

const truncate = (name: string, max = 22) => (name.length > max ? `${name.slice(0, max - 1)}…` : name)
const diagrams = computed(rows)

const labelStyle = (x: number, text: string) => {
  const w = textWidth(text)
  return { left: `${Math.max(0, Math.min(inner.value - w, x - w / 2))}px`, width: `${w}px` }
}
// ---- Stop names on hover (or tap, or keyboard focus on your stops) ----
// Bus-stop ticks are 1 px wide, so rather than a target per stop, the diagram names the stop nearest
// the pointer: one of yours if it's close, else any of the route's stops.
const tip = ref<{ row: number; x: number; text: string } | null>(null)

function nearestStop(row: number, x: number) {
  const diagram = diagrams.value[row]
  if (!diagram) return null
  let best: { x: number; text: string; distance: number } | null = null
  for (const stop of diagram.stops) {
    const distance = Math.abs(stop.x - x)
    if (distance <= Math.max(12, stop.size / 2 + 4) && (!best || distance < best.distance)) {
      best = { x: stop.x, text: `${stop.stop.name} · ${formatNumber(stop.count)} ${stop.count === 1 ? 'ride' : 'rides'}`, distance }
    }
  }
  if (best) return best
  for (const tick of diagram.ticks) {
    const distance = Math.abs(tick.x - x)
    if (distance <= 8 && (!best || distance < best.distance)) best = { x: tick.x, text: tick.name, distance }
  }
  return best
}

function point(row: number, event: PointerEvent) {
  const band = event.currentTarget as HTMLElement
  const hit = nearestStop(row, event.clientX - band.getBoundingClientRect().left)
  tip.value = hit ? { row, x: hit.x, text: hit.text } : null
}

const tipStyle = (x: number, text: string) => {
  const w = text.length * 6.6 + 16
  return { left: `${Math.max(0, Math.min(inner.value - w, x - w / 2))}px` }
}

const changeLabel = (bullets: Bullet[]) => `Also served by ${bullets.map((bullet) => bullet.text).join(', ')}`
</script>

<template>
  <div ref="root" class="flex h-full flex-col divide-y divide-line">
    <div v-for="(diagram, row) in diagrams" :key="diagram.total.key" class="flex min-h-0 flex-1 flex-col px-3 py-2 sm:px-4" :class="focusedKey === diagram.total.key ? 'bg-soft' : ''">
      <!-- Header: the badge swaps the route; "Show on map" focuses it on the map. -->
      <div class="flex items-center gap-2">
        <RoutePicker :current="diagram.total" :routes="routes" :shown="shown" :row="row" @pick="(key) => emit('pick', row, key)" />
        <span class="min-w-0 flex-1 truncate text-xs font-semibold text-muted">{{ diagram.total.route?.long || diagram.total.label }}</span>
        <span class="narrow num shrink-0 text-lg leading-none font-extrabold">{{ formatNumber(diagram.total.count) }}</span>
        <span class="label shrink-0 text-muted">rides</span>
        <button type="button" class="btn-quiet ml-1 min-h-10 shrink-0 px-2 text-xs" @click="emit('showOnMap', diagram.total.key)">Show on map</button>
      </div>

      <!-- The diagram. -->
      <div
        class="relative min-h-[76px] flex-1"
        role="group"
        :aria-label="`${diagram.total.label} line diagram`"
        @pointermove="(e) => e.pointerType === 'mouse' && point(row, e)"
        @pointerdown="(e) => e.pointerType !== 'mouse' && point(row, e)"
        @pointerleave="(e) => e.pointerType === 'mouse' && (tip = null)"
      >
        <span class="absolute top-[34px] -translate-y-1/2 rounded-full" :class="diagram.rail ? 'h-[8px]' : 'h-[6px]'" :style="{ left: `${MARGIN - 6}px`, right: `${MARGIN - 6}px`, background: diagram.color }" />
        <!-- Every stop on the route: dots for rail stations, ticks below the line for bus stops. -->
        <template v-for="(tick, i) in diagram.ticks" :key="i">
          <span v-if="diagram.rail" class="absolute top-[34px] size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-bg" :style="{ left: `${tick.x}px`, borderColor: diagram.color }" />
          <span v-else class="absolute top-[38px] h-[6px] w-px -translate-x-1/2 opacity-50" :style="{ left: `${tick.x}px`, background: diagram.color }" />
        </template>
        <!-- Your stops: rings sized by rides, with badges for the other shown lines that stop there. -->
        <span
          v-for="stop in diagram.stops"
          :key="stop.stop.id"
          class="absolute top-[34px] -translate-x-1/2 -translate-y-1/2 rounded-full border-4 bg-bg focus-visible:outline-2 focus-visible:outline-offset-2"
          :style="{ left: `${stop.x}px`, width: `${stop.size}px`, height: `${stop.size}px`, borderColor: diagram.color }"
          tabindex="0"
          :aria-label="`${stop.stop.name}: ${formatNumber(stop.count)} rides`"
          @focus="tip = { row, x: stop.x, text: `${stop.stop.name} · ${formatNumber(stop.count)} ${stop.count === 1 ? 'ride' : 'rides'}` }"
          @blur="tip = null"
        />
        <span
          v-for="stop in diagram.stops.filter((s) => s.changes.length)"
          :key="`c-${stop.stop.id}`"
          class="absolute top-[50px] flex -translate-x-1/2 gap-0.5"
          :style="{ left: `${stop.x}px` }"
          :aria-label="changeLabel(stop.changes)"
        >
          <span
            v-for="change in stop.changes"
            :key="change.text"
            class="narrow inline-flex size-[14px] items-center justify-center text-[8px] leading-none font-black"
            :class="change.round ? 'rounded-full' : 'rounded-[22%]'"
            :style="{ background: change.color, color: change.textColor }"
          >{{ change.text }}</span>
        </span>
        <!-- Names of your busiest stops, above the line. -->
        <span
          v-for="stop in diagram.stops.filter((s) => s.label)"
          :key="`l-${stop.stop.id}`"
          class="absolute top-[2px] truncate text-center text-[11px] leading-tight font-bold whitespace-nowrap"
          :style="labelStyle(stop.x, stop.label!)"
        >{{ stop.label }}</span>
        <!-- End stops. -->
        <span class="absolute bottom-0 left-0 max-w-[45%] truncate text-[10px] font-bold tracking-wide text-faint uppercase">{{ diagram.ends[0] }}</span>
        <span class="absolute right-0 bottom-0 max-w-[45%] truncate text-right text-[10px] font-bold tracking-wide text-faint uppercase">{{ diagram.ends[1] }}</span>
        <!-- The hovered (or tapped, or focused) stop's name, over the labels. -->
        <span
          v-if="tip && tip.row === row"
          class="pointer-events-none absolute top-0 z-10 bg-band px-2 py-1 text-[11px] leading-tight font-bold whitespace-nowrap text-band-fg"
          :style="tipStyle(tip.x, tip.text)"
          aria-hidden="true"
        >{{ tip.text }}</span>
        <!-- Some readers (on Link and RapidRide platforms, some buses) log only the line, not the stop. -->
        <span v-if="!diagram.stops.length" class="absolute top-[34px] left-1/2 -translate-x-1/2 -translate-y-1/2 bg-bg px-2 text-[11px] font-bold whitespace-nowrap text-muted">
          ORCA didn't record stops for these rides
        </span>
      </div>
    </div>
  </div>
</template>
