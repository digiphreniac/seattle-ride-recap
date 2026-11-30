<script setup lang="ts">
import { IconPin, IconPinFilled } from '@tabler/icons-vue'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useReducedMotion } from '../composables/useReducedMotion'
import { bulletFor, type Bullet } from '../lib/bullets'
import { formatNumber, plural } from '../lib/format'
import { LineBoard } from '../lib/lineBoard'
import { layoutLine } from '../lib/lineLayout'
import type { ReplayNow } from '../lib/replayNow'
import { isRide, type Ride, type RouteTotal } from '../lib/stats'
import type { Stop } from '../lib/transit-data'
import { useSession } from '../stores/session'
import NowTarget from './ui/NowTarget.vue'
import Segmented from './ui/Segmented.vue'
import RouteBullet from './ui/RouteBullet.vue'

/**
 * Replay's "Lines" view, with no scrolling:
 *  - a rail of every line ridden so far (in the order you first rode them, so badges never move)
 *  - the featured line: the current ride's line in full detail (stop names, the "now" target and
 *    plate, interchange badges, where it continues), drawn in fixed lanes so nothing collides
 *  - a board of compact rows, as many as fit; rows stay in place and a newcomer takes over the row
 *    of the line it replaces (see lib/lineBoard.ts)
 *  - "All lines": every line as a thin row, at a glance
 * Keep pins a line to the board; picking a line shows it as the featured line ("Follow ride" returns).
 */
const props = defineProps<{ routes: RouteTotal[]; rides: Ride[]; current: ReplayNow | null; playing: boolean; finished: boolean }>()
const session = useSession()
const reducedMotion = useReducedMotion()

const RAIL_TYPES = new Set([0, 1, 2, 5, 7, 12])
const RAIL_H = 44
const ROW_H = 40
const MINI_H = 22
const MARGIN = 24
const GUTTER_L = 44
const GUTTER_R = 52

// ---- Size ----

const root = ref<HTMLElement | null>(null)
const width = ref(800)
const height = ref(480)
let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    if (!entry.contentRect.width) return // hidden (v-show): keep the last size
    width.value = entry.contentRect.width
    height.value = entry.contentRect.height
  })
  if (!root.value) return
  observer.observe(root.value)
  const rect = root.value.getBoundingClientRect()
  if (rect.width) [width.value, height.value] = [rect.width, rect.height]
})
onBeforeUnmount(() => observer?.disconnect())
const narrow = computed(() => width.value < 480)
const featuredH = computed(() => (narrow.value ? 120 : 132))
/** Board rows that fit under the rail and the featured line. */
const rowCount = computed(() => Math.max(3, Math.min(8, Math.floor((height.value - RAIL_H - featuredH.value - 8) / ROW_H))))

// ---- Lines so far ----

const totalsByKey = computed(() => new Map(props.routes.filter((route) => route.route).map((route) => [route.key, route])))
const counts = computed(() => new Map([...totalsByKey.value].map(([key, route]) => [key, route.count])))
/** Lines in the order first ridden (the rail never reorders). */
const firstRidden = computed(() => {
  const seen = new Set<string>()
  for (const ride of props.rides) if (isRide(ride) && ride.routeKey && counts.value.has(ride.routeKey)) seen.add(ride.routeKey)
  return [...seen]
})
const lastRideKey = computed(() => {
  for (let i = props.rides.length - 1; i >= 0; i -= 1) {
    const key = props.rides[i].routeKey
    if (isRide(props.rides[i]) && key && counts.value.has(key)) return key
  }
  return null
})
const ranked = computed(() => [...counts.value.keys()].sort((a, b) => counts.value.get(b)! - counts.value.get(a)!))

// ---- Mode, focus and the board ----

const mode = ref<'auto' | 'all'>('auto')
/** A line the rider picked to feature; null = follow the ride. */
const focusKey = ref<string | null>(null)
const featuredKey = computed(() => {
  const key = focusKey.value ?? props.current?.routeKey ?? lastRideKey.value ?? ranked.value[0] ?? null
  return key && counts.value.has(key) ? key : null
})

let board = new LineBoard(rowCount.value)
const slots = shallowRef<Array<string | null>>([...board.slots])
const kept = shallowRef(new Set<string>())
const sync = () => {
  slots.value = [...board.slots]
  kept.value = new Set(board.kept)
}
let landedLength = 0

/** Rebuild without history (scrubbing, jumping back): kept lines, the featured line, then the most-ridden. */
function rebuild() {
  const keep = [...board.kept].filter((key) => counts.value.has(key))
  board = new LineBoard(rowCount.value)
  for (const key of keep) {
    board.kept.add(key)
    board.land(key, -Infinity, -Infinity, counts.value)
  }
  if (featuredKey.value) board.land(featuredKey.value, props.rides.length, performance.now(), counts.value)
  board.fill(counts.value)
  landedLength = props.rides.length
  sync()
}
function settle() {
  board.settle(ranked.value.slice(0, rowCount.value))
  sync()
}

watch(
  () => props.current?.id,
  () => {
    const key = props.current?.routeKey
    landedLength = props.rides.length
    if (!key || !counts.value.has(key)) return
    board.land(key, props.rides.length, performance.now(), counts.value)
    sync()
  },
  { flush: 'sync' },
)
watch(
  () => props.rides.length,
  (length) => {
    if (length === 0) {
      focusKey.value = null
      board.reset()
      sync()
    } else if (!props.playing && length !== landedLength) rebuild()
  },
)
watch(rowCount, (size) => {
  board.resize(size, counts.value, featuredKey.value)
  if (props.finished) board.settle(ranked.value.slice(0, size))
  sync()
})
watch(
  () => props.finished,
  (finished) => {
    if (!finished) return
    focusKey.value = null
    settle()
  },
)
onMounted(() => (props.finished ? settle() : rebuild()))

function feature(key: string) {
  focusKey.value = key
  mode.value = 'auto'
  if (!board.keys.includes(key)) {
    board.land(key, props.rides.length, performance.now(), counts.value)
    sync()
  }
}
function toggleKeep(key: string) {
  board.toggleKeep(key)
  if (!board.keys.includes(key) && board.kept.has(key)) board.land(key, props.rides.length, performance.now(), counts.value)
  sync()
}

// ---- Drawing ----

const animate = computed(() => !reducedMotion.value && !props.current?.rain)
const textWidth = (text: string) => text.length * 6.2
const truncate = (name: string, max = 22) => (name.length > max ? `${name.slice(0, max - 1)}…` : name)
const bulletOf = (total: RouteTotal) => bulletFor(total.route, total.label, total.color)

/** Rides per stop, per line. */
const perRoute = computed(() => {
  const map = new Map<string, Map<string, { stop: Stop; count: number }>>()
  for (const ride of props.rides) {
    if (!isRide(ride) || !ride.stop || !ride.routeKey) continue
    let stops = map.get(ride.routeKey)
    if (!stops) map.set(ride.routeKey, (stops = new Map()))
    const entry = stops.get(ride.stop.id) ?? { stop: ride.stop, count: 0 }
    entry.count += 1
    stops.set(ride.stop.id, entry)
  }
  return map
})

function lineFor(key: string, length: number, margin: number) {
  const total = totalsByKey.value.get(key)!
  const route = total.route!
  const visited = [...(perRoute.value.get(key)?.values() ?? [])]
  const layout = layoutLine({
    order: session.transit?.routeOrder.get(route.id),
    routeStops: session.transit?.stopsByRoute.get(route.id) ?? [],
    visited: visited.map((entry) => entry.stop),
    length,
    margin,
    extent: 'visited',
  })
  return { total, route, visited, layout, rail: RAIL_TYPES.has(route.type), color: total.color, bullet: bulletOf(total) }
}

/** The featured line, drawn in fixed lanes: labels + plate, line + rings, interchange badges, where it continues. */
const featured = computed(() => {
  const key = featuredKey.value
  if (!key) return null
  const inner = Math.max(120, width.value - 32)
  const line = lineFor(key, inner - 2 * MARGIN, MARGIN)
  const now = props.current
  const isNowLine = now?.routeKey === key
  const max = Math.max(1, ...line.visited.map((entry) => entry.count))
  // Interchanges: other lines on the board (or the rail) that also serve this stop.
  const others = new Map<string, RouteTotal>()
  for (const k of [...slots.value, ...firstRidden.value]) {
    const t = k && k !== key ? totalsByKey.value.get(k) : null
    if (t?.route && !others.has(t.route.id)) others.set(t.route.id, t)
  }
  const stops = line.visited
    .map((entry) => ({
      ...entry,
      x: line.layout.x(entry.stop),
      size: Math.round(12 + 10 * Math.sqrt(entry.count / max)),
      isNow: isNowLine && now?.stopId === entry.stop.id,
      changes: entry.stop.routes.filter((other) => others.has(other.id)).map((other) => bulletOf(others.get(other.id)!)),
    }))
    .sort((a, b) => b.count - a.count)

  const box = (x: number, w: number): [number, number] => {
    const left = Math.max(0, Math.min(inner - w, x - w / 2))
    return [left, left + w]
  }
  // Plate (the current stop's name, or "Stop not recorded"), then your busiest stops' names around it.
  const nowStop = stops.find((stop) => stop.isNow)
  let plate: { text: string; left: number } | null = null
  if (isNowLine && now?.plate && !now.rain) {
    const text = now.stopName ?? 'Stop not recorded'
    plate = { text, left: box(nowStop?.x ?? inner / 2, textWidth(text) + 12)[0] }
  } else if (props.finished && !focusKey.value && key === lastRideKey.value) {
    const last = [...props.rides].reverse().find((ride) => isRide(ride) && ride.routeKey === key)
    if (last?.stop) {
      const text = `Last ride · ${last.stop.name}`
      plate = { text, left: box(line.layout.x(last.stop), textWidth(text) + 12)[0] }
    }
  }
  const placed: Array<[number, number]> = plate ? [[plate.left, plate.left + textWidth(plate.text) + 12]] : []
  const labels = new Map<string, string>()
  for (const stop of stops) {
    if (labels.size >= (narrow.value ? 1 : 3)) break
    if (stop.isNow && plate) continue
    const text = `${truncate(stop.stop.name)} · ${formatNumber(stop.count)}`
    const [left, right] = box(stop.x, textWidth(text))
    if (placed.some(([a, b]) => left < b + 8 && right > a - 8)) continue
    placed.push([left, right])
    labels.set(stop.stop.id, text)
  }
  // Interchange badges: at most 3 per stop; a group that would overlap another drops to an ink outline.
  const badgeBoxes: Array<[number, number]> = []
  const drawn = stops.map((stop) => {
    const label = labels.get(stop.stop.id) ?? null
    const labelLeft = label ? box(stop.x, textWidth(label))[0] : 0
    if (!stop.changes.length) return { ...stop, label, labelLeft, badges: [] as Bullet[], more: 0, outline: false }
    const shown = stop.changes.slice(0, 3)
    const [left, right] = box(stop.x, shown.length * 16 + (stop.changes.length > 3 ? 18 : 0))
    if (badgeBoxes.some(([a, b]) => left < b + 4 && right > a - 4)) return { ...stop, label, labelLeft, badges: [] as Bullet[], more: 0, outline: true }
    badgeBoxes.push([left, right])
    return { ...stop, label, labelLeft, badges: shown, more: stop.changes.length - shown.length, outline: false }
  })
  return { ...line, key, inner, stops: drawn, plate, isNowLine }
})

/** Compact board rows: badge, line, your stops as dots (outlined where another board line also stops), count. */
const boardRows = computed(() => {
  const shownIds = new Set(slots.value.map((k) => (k ? totalsByKey.value.get(k)?.route?.id : null)).filter(Boolean))
  const length = Math.max(60, width.value - GUTTER_L - GUTTER_R - 16)
  return slots.value.map((key, slot) => {
    if (!key || !totalsByKey.value.has(key)) return { slot, line: null }
    const line = lineFor(key, length, 8)
    const max = Math.max(1, ...line.visited.map((entry) => entry.count))
    const isNow = props.current?.routeKey === key
    return {
      slot,
      key,
      line,
      isNow,
      kept: kept.value.has(key),
      featured: key === featuredKey.value,
      stops: line.visited.map((entry) => ({
        ...entry,
        x: line.layout.x(entry.stop),
        size: Math.round(6 + 4 * Math.sqrt(entry.count / max)),
        isNow: isNow && props.current?.stopId === entry.stop.id,
        interchange: entry.stop.routes.some((other) => other.id !== line.route.id && shownIds.has(other.id)),
      })),
    }
  })
})
const rowsShown = computed(() => boardRows.value.filter((row) => row.line))

// ---- Rail ----

const railCapacity = computed(() => Math.max(3, Math.floor((width.value - 24 - (narrow.value ? 110 : 170)) / 34)))
const railChips = computed(() => {
  const keys = firstRidden.value
  const max = Math.max(1, ...keys.map((key) => counts.value.get(key) ?? 0))
  const room = keys.length > railCapacity.value ? railCapacity.value - 1 : keys.length
  const visible = keys.slice(0, room)
  // The current line stays visible even when the rail overflows.
  const now = props.current?.routeKey
  if (now && keys.includes(now) && !visible.includes(now) && room > 0) visible[room - 1] = now
  return {
    chips: visible.map((key) => {
      const total = totalsByKey.value.get(key)!
      const onBoard = slots.value.includes(key)
      return {
        key,
        bullet: bulletOf(total),
        share: (counts.value.get(key) ?? 0) / max,
        onBoard,
        isNow: now === key,
        kept: kept.value.has(key),
        label: `${total.label}${total.route?.long ? `, ${total.route.long}` : ''}: ${plural(total.count, 'ride')}${onBoard ? ', on the board' : ''}${now === key ? ', current ride' : ''}${kept.value.has(key) ? ', kept' : ''}`,
      }
    }),
    more: keys.length - visible.length,
  }
})

/** Arrow keys move along the rail (one tab stop for the whole rail). */
function railKeys(event: KeyboardEvent) {
  const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button[data-chip]')]
  const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const next = event.key === 'ArrowRight' ? i + 1 : event.key === 'ArrowLeft' ? i - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : null
  if (next == null) return
  event.preventDefault()
  buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus()
}

// ---- All lines ----

const allLines = computed(() => {
  const keys = ranked.value
  const perColumn = Math.max(1, Math.floor((height.value - RAIL_H - 16) / MINI_H))
  const maxColumns = narrow.value ? 2 : 3
  const columns = Math.min(maxColumns, Math.max(1, Math.ceil(keys.length / perColumn)))
  const capacity = columns * perColumn
  const shown = keys.length > capacity ? keys.slice(0, capacity - 1) : keys
  const length = Math.max(40, (width.value - 24 - (columns - 1) * 24) / columns - 80)
  return {
    columns,
    rest: keys.length - shown.length,
    restRides: keys.slice(shown.length).reduce((sum, key) => sum + (counts.value.get(key) ?? 0), 0),
    rows: shown.map((key) => {
      const line = lineFor(key, length, 4)
      return { key, line, isNow: props.current?.routeKey === key, dots: line.visited.map((entry) => line.layout.x(entry.stop)) }
    }),
  }
})

// ---- Stop names on hover ----

const tip = ref<{ id: string; x: number; text: string } | null>(null)
function point(id: string, stops: Array<{ x: number; size: number; stop: Stop; count: number }>, ticks: Array<{ x: number; name: string }>, event: PointerEvent) {
  const x = event.clientX - (event.currentTarget as HTMLElement).getBoundingClientRect().left
  let best: { x: number; text: string; d: number } | null = null
  for (const stop of stops) {
    const d = Math.abs(stop.x - x)
    if (d <= Math.max(10, stop.size / 2 + 4) && (!best || d < best.d)) best = { x: stop.x, text: `${stop.stop.name} · ${plural(stop.count, 'ride')}`, d }
  }
  if (!best) {
    for (const tick of ticks) {
      const d = Math.abs(tick.x - x)
      if (d <= 8 && (!best || d < best.d)) best = { x: tick.x, text: tick.name, d }
    }
  }
  tip.value = best ? { id, x: best.x, text: best.text } : null
}
const tipLeft = (x: number, text: string, room: number) => {
  const w = text.length * 6.6 + 16
  return `${Math.max(0, Math.min(room - w, x - w / 2))}px`
}

const finishedText = computed(() => {
  const n = Math.min(rowCount.value, ranked.value.length)
  return narrow.value ? `Top ${n} of ${ranked.value.length}` : `Finished · your ${n} most-ridden of ${plural(ranked.value.length, 'line')}`
})
const status = computed(() => (props.finished ? finishedText.value : `${rowsShown.value.length} of ${plural(ranked.value.length, 'line')}, recent and most-ridden`))
const featuredNote = computed(() => {
  if (focusKey.value) return null
  if (props.finished) return finishedText.value
  if (featured.value?.isNowLine && props.current && !props.current.stopId) return 'Stop not recorded'
  return null
})
</script>

<template>
  <div ref="root" class="flex h-full flex-col" :class="animate ? '' : 'still'">
    <!-- Rail: every line so far, at a glance. -->
    <div class="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-2">
      <div class="flex min-w-0 flex-1 items-center gap-0.5" role="toolbar" aria-label="Your lines so far" @keydown="railKeys">
        <button
          v-for="(chip, i) in railChips.chips"
          :key="chip.key"
          data-chip
          type="button"
          class="relative flex h-10 w-8 shrink-0 flex-col items-center justify-center gap-[3px] rounded-sm hover:bg-soft"
          :class="chip.onBoard || chip.key === featuredKey ? '' : 'opacity-60'"
          :tabindex="i === 0 ? 0 : -1"
          :aria-label="`${chip.label}. Show this line`"
          :aria-pressed="featuredKey === chip.key && focusKey != null"
          :title="chip.label"
          @click="feature(chip.key)"
        >
          <span class="rounded-full" :class="chip.isNow ? 'outline-[1.5px] outline-offset-2 outline-fg outline-solid' : ''"><RouteBullet :bullet="chip.bullet" size="sm" /></span>
          <span class="h-[2px] w-6 bg-line"><span class="block h-full" :class="chip.onBoard ? 'bg-fg' : 'bg-faint'" :style="{ width: `${Math.max(12, chip.share * 100)}%` }" /></span>
          <IconPinFilled v-if="chip.kept" class="absolute -top-0.5 -right-0.5 size-3 text-fg" aria-hidden="true" />
        </button>
        <button v-if="railChips.more" type="button" class="label h-8 shrink-0 rounded-sm px-1.5 hover:bg-soft" :aria-label="`${railChips.more} more lines. Show all lines`" @click="mode = 'all'">+{{ railChips.more }}</button>
      </div>
      <Segmented v-if="ranked.length > 1" v-model="mode" :options="[{ value: 'auto', label: 'Auto' }, { value: 'all', label: narrow ? 'All' : 'All lines' }]" label="Lines view" />
    </div>

    <!-- Auto: the featured line, then the board. -->
    <div v-if="mode === 'auto'" class="flex min-h-0 flex-1 flex-col" :class="rowsShown.length <= 1 ? 'justify-center' : ''">
      <section v-if="featured" class="relative shrink-0 px-4 pt-2" :style="{ height: `${featuredH}px` }" :aria-label="`Featured line: ${featured.total.label}`">
        <span v-if="featured.isNowLine && current" class="absolute inset-y-0 left-0 w-[3px] bg-fg" aria-hidden="true" />
        <div class="flex h-8 items-center gap-2">
          <RouteBullet :bullet="featured.bullet" size="sm" />
          <span class="min-w-0 flex-1 truncate text-xs font-semibold text-muted">
            <template v-if="focusKey">Showing {{ featured.total.label }} · <button type="button" class="font-bold text-fg underline underline-offset-2" @click="focusKey = null">Follow ride</button></template>
            <template v-else>{{ featuredNote ?? (featured.route.long || featured.total.label) }}</template>
            <template v-if="finished && !focusKey && ranked.length > rowCount"> · <button type="button" class="font-bold text-fg underline underline-offset-2" @click="mode = 'all'">{{ narrow ? 'All' : 'All lines' }} →</button></template>
          </span>
          <span class="narrow num shrink-0 text-lg leading-none font-extrabold">{{ formatNumber(featured.total.count) }}</span>
          <span class="label shrink-0 text-muted">{{ featured.total.count === 1 ? 'ride' : 'rides' }}</span>
          <button
            v-if="ranked.length > 1"
            type="button"
            class="btn size-8 shrink-0 p-0 hover:bg-soft"
            :aria-pressed="kept.has(featured.key)"
            :aria-label="kept.has(featured.key) ? `Stop keeping ${featured.total.label} on the board` : `Keep ${featured.total.label} on the board`"
            :title="kept.has(featured.key) ? 'Kept on the board' : 'Keep on the board'"
            @click="toggleKeep(featured.key)"
          >
            <IconPinFilled v-if="kept.has(featured.key)" class="size-4" /><IconPin v-else class="size-4 text-muted" />
          </button>
        </div>

        <Transition :name="animate ? 'fswap' : ''">
          <div
            :key="featured.key"
            class="absolute inset-x-4 bottom-1"
            :class="narrow ? 'h-[80px]' : 'h-[88px]'"
            role="group"
            :aria-label="`${featured.total.label} line so far`"
            @pointermove="(e) => e.pointerType === 'mouse' && point('f', featured!.stops, featured!.layout.ticks, e)"
            @pointerdown="(e) => e.pointerType !== 'mouse' && point('f', featured!.stops, featured!.layout.ticks, e)"
            @pointerleave="(e) => e.pointerType === 'mouse' && (tip = null)"
          >
            <!-- Lane 2: the line, its stops, your stops, the "now" target. -->
            <span class="absolute top-[34px] -translate-y-1/2 rounded-full" :class="featured.rail ? 'h-[8px]' : 'h-[6px]'" :style="{ left: `${MARGIN - 6}px`, right: `${MARGIN - 6}px`, background: featured.color }" />
            <template v-for="(tick, i) in featured.layout.ticks" :key="i">
              <span v-if="featured.rail" class="moves absolute top-[34px] size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-bg" :style="{ left: `${tick.x}px`, borderColor: featured.color }" />
              <span v-else class="moves absolute top-[38px] h-[5px] w-px -translate-x-1/2 opacity-50" :style="{ left: `${tick.x}px`, background: featured.color }" />
            </template>
            <span
              v-for="stop in featured.stops"
              :key="stop.stop.id"
              class="moves absolute top-[34px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] bg-bg"
              :class="[stop.isNow && current?.firstVisit && animate ? 'appear' : '', stop.outline ? 'ring-[1.5px] ring-fg ring-offset-1 ring-offset-bg' : '']"
              :style="{ left: `${stop.x}px`, width: `${stop.size}px`, height: `${stop.size}px`, borderColor: featured.color }"
            >
              <Transition :name="reducedMotion ? 'xfade' : 'now'" :css="!current?.rain">
                <NowTarget v-if="stop.isNow" :key="current!.id" :size="45" :weight="2" />
              </Transition>
              <span v-if="stop.isNow && current?.firstVisit && animate" :key="`ring-${current.id}`" class="first-ring pointer-events-none absolute top-1/2 left-1/2 rounded-full border-[1.5px] border-fg" aria-hidden="true" />
            </span>
            <!-- Lane 3: interchange badges under their stop. -->
            <span
              v-for="stop in featured.stops.filter((s) => s.badges.length)"
              :key="`c-${stop.stop.id}`"
              class="moves absolute top-[52px] flex -translate-x-1/2 gap-0.5"
              :style="{ left: `${stop.x}px` }"
              :title="`Also ${stop.badges.map((b) => b.text).join(', ')}`"
            >
              <span
                v-for="badge in stop.badges"
                :key="badge.text"
                class="narrow inline-flex size-[14px] items-center justify-center text-[8px] leading-none font-black"
                :class="badge.round ? 'rounded-full' : 'rounded-[22%]'"
                :style="{ background: badge.color, color: badge.textColor }"
              >{{ badge.text }}</span>
              <span v-if="stop.more" class="text-[9px] font-bold text-muted">+{{ stop.more }}</span>
            </span>
            <!-- Lane 1: your busiest stops' names, and the plate. -->
            <span
              v-for="stop in featured.stops.filter((s) => s.label)"
              :key="`l-${stop.stop.id}`"
              class="moves absolute top-0 text-[11px] leading-tight font-bold whitespace-nowrap"
              :style="{ left: `${stop.labelLeft}px` }"
            >{{ stop.label }}</span>
            <Transition :name="reducedMotion ? 'xfade' : 'plate'" :css="!current?.rain">
              <span v-if="featured.plate" :key="`${featured.plate.text}-${current?.id ?? 0}`" class="pointer-events-none absolute -top-0.5 z-10 bg-fg/88 px-1.5 py-0.5 text-[11px] leading-tight font-bold whitespace-nowrap text-bg" :style="{ left: `${featured.plate.left}px` }">{{ featured.plate.text }}</span>
            </Transition>
            <!-- Lane 4: where the route goes on to. -->
            <span v-if="featured.layout.ends[0]" class="absolute bottom-0 left-0 max-w-[45%] truncate text-[10px] font-bold tracking-wide text-faint uppercase">← {{ featured.layout.ends[0] }}</span>
            <span v-if="featured.layout.ends[1]" class="absolute right-0 bottom-0 max-w-[45%] truncate text-right text-[10px] font-bold tracking-wide text-faint uppercase">{{ featured.layout.ends[1] }} →</span>
            <span v-if="!featured.stops.length && !featured.plate" class="absolute top-[34px] left-1/2 -translate-x-1/2 -translate-y-1/2 bg-bg px-2 text-[11px] font-bold whitespace-nowrap text-muted">No stops recorded on this line yet</span>
            <span v-if="tip && tip.id === 'f'" class="pointer-events-none absolute -top-0.5 z-20 bg-band px-2 py-1 text-[11px] leading-tight font-bold whitespace-nowrap text-band-fg" :style="{ left: tipLeft(tip.x, tip.text, featured.inner) }" aria-hidden="true">{{ tip.text }}</span>
          </div>
        </Transition>
      </section>

      <!-- The board: compact rows that stay in place. -->
      <ol v-if="rowsShown.length > 1" class="border-t border-line" :aria-label="status">
        <template v-for="row in boardRows" :key="row.slot">
          <li v-if="row.line" class="relative overflow-hidden border-b border-line" :style="{ height: `${ROW_H}px` }">
            <Transition :name="animate ? 'slot' : ''" mode="out-in">
              <button
                :key="row.key"
                type="button"
                class="flex h-full w-full items-center text-left hover:bg-soft"
                :class="row.featured && focusKey ? 'bg-soft' : ''"
                :aria-label="`${row.line.total.label}: ${plural(row.line.total.count, 'ride')}${row.isNow ? ', current ride' : ''}${row.kept ? ', kept' : ''}. Show this line`"
                @click="feature(row.key!)"
              >
                <span v-if="row.isNow" class="absolute inset-y-0 left-0 w-[3px] bg-fg" aria-hidden="true" />
                <span class="relative flex shrink-0 justify-center" :style="{ width: `${GUTTER_L}px` }">
                  <RouteBullet :bullet="row.line.bullet" size="sm" />
                  <IconPinFilled v-if="row.kept" class="absolute -top-1 right-1 size-3 text-fg" aria-hidden="true" />
                </span>
                <span
                  class="relative h-full min-w-0 flex-1"
                  @pointermove="(e) => e.pointerType === 'mouse' && point(`r${row.slot}`, row.stops!, [], e)"
                  @pointerleave="(e) => e.pointerType === 'mouse' && (tip = null)"
                >
                  <span class="absolute top-1/2 -translate-y-1/2 rounded-full" :class="row.line.rail ? 'h-[6px]' : 'h-1'" :style="{ left: '4px', right: '4px', background: row.line.color }" />
                  <span
                    v-for="stop in row.stops"
                    :key="stop.stop.id"
                    class="moves absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
                    :class="stop.interchange ? 'ring-[1.5px] ring-fg' : ''"
                    :style="{ left: `${stop.x}px`, width: `${stop.size}px`, height: `${stop.size}px`, background: row.line.color, boxShadow: '0 0 0 1.5px var(--color-bg)' }"
                  >
                    <NowTarget v-if="stop.isNow" :size="30" :weight="2.5" />
                  </span>
                  <span v-if="tip && tip.id === `r${row.slot}`" class="pointer-events-none absolute top-0.5 z-20 bg-band px-2 py-0.5 text-[11px] leading-tight font-bold whitespace-nowrap text-band-fg" :style="{ left: tipLeft(tip.x, tip.text, width - GUTTER_L - GUTTER_R) }" aria-hidden="true">{{ tip.text }}</span>
                </span>
                <span class="narrow num shrink-0 pr-3 text-right text-lg leading-none font-extrabold" :style="{ width: `${GUTTER_R}px` }">{{ formatNumber(row.line.total.count) }}</span>
              </button>
            </Transition>
          </li>
        </template>
      </ol>
      <p class="sr-only" aria-live="polite">{{ playing ? '' : status }}</p>
    </div>

    <!-- All lines: every line as a thin row, at a glance. -->
    <div v-else class="grid min-h-0 flex-1 content-start gap-x-6 px-3 py-2" :style="{ gridTemplateColumns: `repeat(${allLines.columns}, minmax(0, 1fr))` }">
      <button
        v-for="row in allLines.rows"
        :key="row.key"
        type="button"
        class="relative flex items-center gap-2 text-left hover:bg-soft"
        :style="{ height: `${MINI_H}px` }"
        :aria-label="`${row.line.total.label}: ${plural(row.line.total.count, 'ride')}. Show this line`"
        :title="`${row.line.total.label}${row.line.route.long ? ` · ${row.line.route.long}` : ''}`"
        @click="feature(row.key)"
      >
        <span v-if="row.isNow" class="absolute inset-y-0 -left-1.5 w-[3px] bg-fg" aria-hidden="true" />
        <span class="flex w-6 shrink-0 justify-center"><RouteBullet :bullet="row.line.bullet" size="sm" class="scale-75" /></span>
        <span class="relative h-full min-w-0 flex-1">
          <span class="absolute inset-x-1 top-1/2 h-[3px] -translate-y-1/2 rounded-full" :style="{ background: row.line.color }" />
          <span v-for="(x, i) in row.dots" :key="i" class="absolute top-1/2 size-[6px] -translate-x-1/2 -translate-y-1/2 rounded-full" :style="{ left: `${x}px`, background: row.line.color, boxShadow: '0 0 0 1px var(--color-bg)' }" />
        </span>
        <span class="narrow num w-8 shrink-0 text-right text-sm font-extrabold">{{ formatNumber(row.line.total.count) }}</span>
      </button>
      <p v-if="allLines.rest" class="flex items-center text-xs text-muted" :style="{ height: `${MINI_H}px` }">+{{ plural(allLines.rest, 'line') }} · {{ plural(allLines.restRides, 'ride') }}</p>
    </div>
  </div>
</template>

<style scoped>
.moves {
  transition:
    left 400ms cubic-bezier(0.215, 0.61, 0.355, 1),
    width 200ms ease-out,
    height 200ms ease-out;
}
.still .moves {
  transition: none;
}
/* The featured line cross-fades in place when it changes (the incoming one rises 6 px). */
.fswap-enter-active {
  transition:
    opacity 160ms ease-out,
    translate 160ms ease-out;
}
.fswap-enter-from {
  opacity: 0;
  translate: 0 6px;
}
.fswap-leave-active {
  display: none;
}
/* A board row's line swaps in place: out 120 ms, in 200 ms. */
.slot-leave-active {
  transition: opacity 120ms ease-in;
}
.slot-enter-active {
  transition: opacity 200ms ease-out;
}
.slot-enter-from,
.slot-leave-to {
  opacity: 0;
}
.now-enter-active {
  animation: lock-on 260ms cubic-bezier(0.215, 0.61, 0.355, 1);
}
.now-leave-active,
.plate-leave-active {
  transition: opacity 120ms ease-out;
}
.now-leave-to,
.plate-leave-to {
  opacity: 0;
}
.plate-enter-active {
  transition: opacity 160ms ease-out;
}
.plate-enter-from {
  opacity: 0;
}
.xfade-enter-active,
.xfade-leave-active {
  transition: opacity 150ms linear;
}
.xfade-enter-from,
.xfade-leave-to {
  opacity: 0;
}
@keyframes lock-on {
  from {
    scale: 1.5;
    opacity: 0;
  }
  to {
    scale: 1;
    opacity: 1;
  }
}
.appear {
  animation: appear 250ms ease-out;
}
@keyframes appear {
  from {
    scale: 0;
  }
}
.first-ring {
  width: 26px;
  height: 26px;
  translate: -50% -50%;
  opacity: 0;
  animation: first-ring 600ms cubic-bezier(0.25, 0.46, 0.45, 0.94);
}
@keyframes first-ring {
  from {
    width: 26px;
    height: 26px;
    opacity: 0.6;
  }
  to {
    width: 68px;
    height: 68px;
    opacity: 0;
  }
}
</style>
