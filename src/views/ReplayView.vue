<script setup lang="ts">
import { IconArrowRight, IconFocus2, IconPlayerPauseFilled, IconPlayerPlayFilled, IconPlayerSkipBackFilled, IconPlayerSkipForwardFilled, IconRotate } from '@tabler/icons-vue'
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui'
import { computed, onActivated, onDeactivated, ref, watch } from 'vue'
import { Bar } from 'vue-chartjs'
import { cartesianOptions, peakColors, useChartTheme } from '../components/charts/chartTheme'
import MapKey from '../components/map/MapKey.vue'
import ReplayLines from '../components/ReplayLines.vue'
import RideMap from '../components/map/RideMap.vue'
import EmptyState from '../components/ui/EmptyState.vue'
import RankList from '../components/ui/RankList.vue'
import RouteBullet from '../components/ui/RouteBullet.vue'
import Section from '../components/ui/Section.vue'
import Segmented from '../components/ui/Segmented.vue'
import { useInsights } from '../composables/useInsights'
import { useMapPrefs } from '../composables/useMapPrefs'
import { useFilePicker } from '../composables/useFilePicker'
import { useSession } from '../stores/session'
import { useReducedMotion } from '../composables/useReducedMotion'
import { useRedrawOnReturn } from '../composables/useRedrawOnReturn'
import { bulletFor } from '../lib/bullets'
import { arcFor, cameraAt, smoother, type Camera } from '../lib/cameraPath'
import { planFollowCamera } from '../lib/followCamera'
import { formatHour, formatNumber, plural } from '../lib/format'
import { beatIndexAt, buildSchedule, gapPhrase, replayTimeAt, scheduleTimeAt } from '../lib/replaySchedule'
import { hasLineColor } from '../lib/colors'
import type { ReplayNow } from '../lib/replayNow'
import { byHour, dateKeyOf, isBoarding, isRide, routeTotals, stopTotals, type Ride } from '../lib/stats'

/*
 * Replay plays in one of two modes:
 *  - Auto (default): playback follows a precomputed schedule (see lib/replaySchedule.ts). Each ride
 *    gets a short dwell, gaps get log-compressed travel time, and camera moves are part of the plan,
 *    timed to arrive just before each ride. Nothing reacts or waits at runtime, so pacing is steady.
 *  - Fixed speeds: replay time runs at the chosen rate.
 * In both, the follow camera follows the planned views (see "Camera"), advancing with playback so pause freezes it like video. Joining the path (play, jumps, scrubbing,
 * re-following) and the end reveal blend in on wall time.
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const SPEEDS = [
  { value: 'auto', label: 'Auto' },
  { value: String(15 * MINUTE), label: '15 min/s' },
  { value: String(HOUR), label: '1 hr/s' },
  { value: String(DAY), label: '1 day/s' },
  { value: String(7 * DAY), label: '1 wk/s' },
]

const BOARDED_REFRESH_MS = 500
/** The date and time on the board update at most 4 times a second. */
const CLOCK_REFRESH_MS = 250
/** Camera durations (seconds, wall clock). */
const ESTABLISH_S = 0.8
const JUMP_S = 0.9
const REFOLLOW_S = 1
const END_HOLD_S = 1.2
const END_REVEAL_S = 2
const SCRUB_SETTLE_MS = 250

const { rides } = useInsights()
const session = useSession()
const pickFiles = useFilePicker()
/** A replay finished during this visit (the view opens at the end, which doesn't count). */
const finishedOnce = ref(false)
const { routesMode, routeNumbers, stopNames } = useMapPrefs()
const theme = useChartTheme()
const redraw = useRedrawOnReturn()
const reducedMotion = useReducedMotion()
const mapRef = ref<InstanceType<typeof RideMap> | null>(null)

const start = computed(() => rides.value[0]?.timestamp ?? 0)
const end = computed(() => rides.value.at(-1)?.timestamp ?? 0)
const schedule = computed(() => buildSchedule(rides.value))

/** Replay time (ms) shown on the map. */
const cursor = ref(end.value)
/** Auto only: position on the schedule, in seconds. */
let playhead = schedule.value.total
const playing = ref(false)
const speed = ref<string | null>('auto')
const isAuto = computed(() => speed.value === 'auto')
const fixedRate = computed(() => (isAuto.value ? DAY : Number(speed.value)))
const now = ref(performance.now())
const atEnd = computed(() => cursor.value >= end.value)

watch([start, end], () => {
  cursor.value = end.value
  playhead = schedule.value.total
  playing.value = false
})

/** How many rides have landed. Changes only when a ride lands, so everything below updates per ride, not per frame. */
const landedCount = computed(() => {
  const list = rides.value
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].timestamp <= cursor.value) lo = mid + 1
    else hi = mid
  }
  return lo
})
const ridesSoFar = computed(() => rides.value.slice(0, landedCount.value))
const stopsSoFar = computed(() => stopTotals(ridesSoFar.value))
const routesSoFar = computed(() => routeTotals(ridesSoFar.value))
/** For the Lines view: every line ridden so far, including ones only ever reached by transferring. */
const linesSoFar = computed(() => routeTotals(ridesSoFar.value, true))
const boardingsSoFar = computed(() => ridesSoFar.value.filter(isBoarding).length)

/** Times of every ride (boardings and transfers), for previous/next. */
const rideTimes = computed(() => rides.value.filter(isRide).map((ride) => ride.timestamp))
const nextRideTime = computed(() => rideTimes.value.find((t) => t > cursor.value) ?? null)
const previousRideTime = computed(() => {
  const times = rideTimes.value
  for (let i = times.length - 1; i >= 0; i -= 1) if (times[i] < cursor.value) return times[i]
  return null
})

/** Map: the geographic map. Lines: the "Your network" line diagrams, growing as stops are visited. */
const view = ref<'map' | 'lines' | null>('map')

/**
 * "Follow rides": the camera keeps the action in view. Any pan or zoom by the user turns it off
 * (they're looking at something); the button or F turns it back on. Off by default with the device's
 * Reduce motion setting; if they turn it on anyway, the camera cuts instead of gliding.
 */
const following = ref(!reducedMotion.value)
const cameraActive = computed(() => following.value && view.value === 'map')

// ---- Camera ----
//
// The follow camera holds each planned view and eases between them (see planFollowCamera): each
// move leaves after a ride's ring and arrives just before the next ride, so stops ring with the
// camera calm. The timeline is parameterized by schedule time, so pause freezes it like video and
// fixed speeds follow the same moves. Joining it (play, jumps, scrubbing, turning follow back on)
// blends in smoothly on wall time.

type Blend = { from: Camera; start: number; duration: number }
let blend: Blend | null = null
/** The closing "everywhere you went" glide (wall clock). */
let endGlide: { from: Camera; to: Camera; arc: number; start: number } | null = null
let endRevealAt: number | null = null
/** Playback waits for the establishing blend after pressing play (the only time it waits). */
let holdUntil = 0
let lastCut: Camera | null = null

const wallSeconds = () => performance.now() / 1000

let pathCache: { key: string; path: NonNullable<ReturnType<typeof planFollowCamera>> } | null = null

/** The camera timeline for the current schedule and map size (built on demand, then cached). */
function cameraPath() {
  const map = mapRef.value
  if (!map) return null
  const key = `${schedule.value.total}|${schedule.value.beats.length}|${window.innerWidth}x${window.innerHeight}`
  if (pathCache?.key === key) return pathCache.path
  const path = planFollowCamera(schedule.value, (points) => map.cameraFor(points), map.widthsBetween)
  if (!path) return null
  pathCache = { key, path }
  return path
}

/** Where the replay is along the camera path: Auto uses the schedule directly; fixed speeds map replay time onto it. */
const pathTime = () => (isAuto.value ? playhead : scheduleTimeAt(schedule.value, cursor.value))

/** Reduce motion: cut to the latest planned view instead of moving continuously. */
function cutCamera(path: NonNullable<ReturnType<typeof cameraPath>>, t: number) {
  const waypoint = [...path.views].reverse().find((w) => w.t <= t + 0.3) ?? path.views[0]
  if (waypoint.camera === lastCut) return
  lastCut = waypoint.camera
  mapRef.value?.setCamera(waypoint.camera)
}

/** Put the camera where the path says, blending in if we're joining the path. Runs every frame. */
function applyCamera(wall: number) {
  const map = mapRef.value
  if (endGlide && map) {
    const u = Math.min(1, (wall - endGlide.start) / END_REVEAL_S)
    map.setCamera(cameraAt(endGlide.from, endGlide.to, smoother(u), endGlide.arc))
    if (u >= 1) endGlide = null
    return
  }
  if (!cameraActive.value || !map || (!playing.value && !blend)) return
  const path = cameraPath()
  if (!path) return
  const t = pathTime()
  if (reducedMotion.value) {
    blend = null
    cutCamera(path, t)
    return
  }
  const target = path.at(t)
  if (!target) return
  if (blend) {
    const u = Math.min(1, (wall - blend.start) / blend.duration)
    map.setCamera(cameraAt(blend.from, target, smoother(u)))
    if (u >= 1) blend = null
  } else {
    map.setCamera(target)
  }
}

/** Blends never zoom faster than this (levels/s), so big jumps take longer (up to BLEND_MAX_S). */
const BLEND_ZOOM_RATE = 1.2
const BLEND_MAX_S = 2.5

/**
 * Smoothly join the (moving) path from wherever the camera is now. Takes at least `minimum`
 * seconds, longer for big zoom changes. Returns the duration used, or 0 if the camera isn't following.
 */
function blendIntoPath(minimum: number) {
  const map = mapRef.value
  const from = map?.getCamera()
  const path = cameraPath()
  if (!cameraActive.value || !from || !path) return 0
  const target = path.at(pathTime())
  const zoomChange = target ? Math.abs(target.zoom - from.zoom) : 0
  const duration = Math.min(BLEND_MAX_S, Math.max(minimum, (zoomChange * 1.5) / BLEND_ZOOM_RATE))
  lastCut = null
  blend = { from, start: wallSeconds(), duration }
  ensureLoop()
  return duration
}

function setFollowing(on: boolean) {
  following.value = on
  if (on) blendIntoPath(REFOLLOW_S)
  else blend = null
}

// ---- Labels ----

/** The Auto chip says what's happening in plain words, changing at most once per ride. */
const autoPhrase = computed(() => {
  const beats = schedule.value.beats
  if (!beats.length) return ''
  void cursor.value // re-evaluate as playback moves
  const i = beatIndexAt(schedule.value, playhead)
  const beat = beats[i]
  const inDwell = playhead < beat.dwellEnd
  const gap = inDwell ? (beats[i - 1]?.gapMs ?? 0) : beat.gapMs
  return gapPhrase(gap)
})

/**
 * The Boarded line follows its own copy of the replay position, refreshed at most twice a second
 * while playing, so it never flickers through stop names faster than anyone can read.
 */
const boardedCursor = ref(cursor.value)
/** The board's clock, refreshed at most CLOCK_REFRESH_MS while playing. */
const clockCursor = ref(cursor.value)
watch(cursor, (value) => {
  if (playing.value) return
  boardedCursor.value = value
  clockCursor.value = value
})
watch(playing, (isPlaying) => {
  if (isPlaying) return
  boardedCursor.value = cursor.value
  clockCursor.value = cursor.value
})

const latest = computed(() => {
  const ride = rides.value.filter((r) => r.timestamp <= boardedCursor.value && isRide(r)).at(-1)
  if (!ride) return null
  return {
    kind: ride.kind === 'transfer' ? 'Transfer' : 'Boarded',
    isNew: visits.value.get(ride)?.n === 1,
    place: ride.stop?.name ?? ride.stopLabel,
    // Add the weekday when the ride wasn't on the clock's day, so "6:47 PM" never reads as later today.
    time: new Date(ride.timestamp).toLocaleString('en-US', {
      ...(ride.dateKey === dateKeyOf(new Date(boardedCursor.value)) ? {} : { weekday: 'short' }),
      hour: 'numeric',
      minute: '2-digit',
    }),
    bullet: ride.routeLabel ? bulletFor(ride.route, ride.routeLabel, ride.color) : null,
  }
})

/**
 * How much of the clock to show. Paused: exact. Auto: by phase (exact while a ride holds, then as
 * much as a gap of that length can show legibly). Fixed speeds: by speed. Hidden parts become
 * dimmed dashes, never fake values like "8:00".
 */
type Precision = 'minute' | 'quarter' | 'hour' | 'none'
const precision = computed<Precision>(() => {
  if (!playing.value) return 'minute'
  if (isAuto.value) {
    void clockCursor.value
    const beat = schedule.value.beats[beatIndexAt(schedule.value, playhead)]
    if (!beat || playhead < beat.dwellEnd) return 'minute'
    if (beat.gapMs < 3 * HOUR) return 'minute'
    if (beat.gapMs < 36 * HOUR) return 'hour'
    return 'none'
  }
  const rate = fixedRate.value
  if (rate <= 15 * MINUTE) return 'minute'
  if (rate <= HOUR) return 'quarter'
  if (rate <= 6 * HOUR) return 'hour'
  return 'none'
})

type Cell = { text: string; dim: boolean }

/** Clock parts, each in its own fixed-width slot so nothing shifts as the time changes. */
const clock = computed(() => {
  const date = new Date(clockCursor.value)
  const hours = date.getHours()
  const level = precision.value
  const hourText = String(hours % 12 || 12).padStart(2, ' ')
  const minutes = level === 'quarter' ? Math.floor(date.getMinutes() / 15) * 15 : date.getMinutes()
  const hideHour = level === 'none'
  const hideMinutes = hideHour || level === 'hour'

  // Always five cells ("H:MM" gets a blank first cell), like a split-flap display.
  const cells: Cell[] = [
    ...[...hourText].map((ch) => ({ text: hideHour ? '–' : ch.trim(), dim: hideHour })),
    { text: ':', dim: hideMinutes },
    ...[...String(minutes).padStart(2, '0')].map((ch) => ({ text: hideMinutes ? '–' : ch, dim: hideMinutes || level === 'quarter' })),
  ]
  const dayAndDate = date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })

  return {
    cells,
    meridiem: { text: hideHour ? '––' : hours < 12 ? 'AM' : 'PM', dim: hideHour },
    weekday: date.toLocaleDateString('en-US', { weekday: 'short' }),
    date: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    note: level === 'minute' ? '' : 'Exact time shows when paused',
    label: hideHour ? dayAndDate : `${dayAndDate}, ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`,
  }
})

// The "Boarded" line fades after 3 real seconds with no new boarding, then returns on the next one.
const BOARDING_FADE_MS = 3000
const boardedAt = ref(0)
const boardingFresh = computed(() => !playing.value || now.value - boardedAt.value < BOARDING_FADE_MS)

// ---- Map effects ----

/** Each ride's visit number at its stop (1 = first time there), and the ride before it. */
const visits = computed(() => {
  const counts = new Map<string, number>()
  const byRide = new Map<Ride, { n: number; previous: Ride | null }>()
  let previous: Ride | null = null
  for (const ride of rides.value) {
    if (!isRide(ride)) continue
    if (ride.stop) {
      const n = (counts.get(ride.stop.id) ?? 0) + 1
      counts.set(ride.stop.id, n)
      byRide.set(ride, { n, previous })
    }
    previous = ride
  }
  return byRide
})

/** Fast taps switch the map to "rain mode"; new-stop announcements pause with it. */
const raining = ref(false)
const announcement = ref('')

/** Wall-clock ms until the next ride after `time`, at the current speed. */
function untilNextRide(time: number) {
  const next = rideTimes.value.find((t) => t > time)
  if (next == null) return null
  if (isAuto.value) return Math.max(0, (scheduleTimeAt(schedule.value, next) - scheduleTimeAt(schedule.value, time)) * 1000)
  return ((next - time) / fixedRate.value) * 1000
}

/** The ride that just landed, drawn by both views (see lib/replayNow.ts). */
const current = ref<ReplayNow | null>(null)
let nowCounter = 0

/** A ride lands: tell the map (whichever view is showing, so it never goes stale) and update "now". */
function landRide(ride: Ride) {
  const visit = visits.value.get(ride)
  tapOnMap(ride)
  current.value = {
    id: ++nowCounter,
    routeKey: ride.routeKey || null,
    stopId: ride.stop?.id ?? null,
    stopName: ride.stop?.name ?? null,
    firstVisit: visit?.n === 1,
    rain: raining.value,
    plate: (isAuto.value || fixedRate.value < HOUR) && stopNames.value,
  }
}

/** Tell the map a ride just landed. */
function tapOnMap(ride: Ride) {
  const map = mapRef.value
  const visit = visits.value.get(ride)
  if (!map || !ride.stop || !visit) return
  const previousStop = visit.previous?.stop ?? null
  raining.value = map.tap({
    stop: ride.stop,
    count: visit.n,
    routeId: ride.route?.id ?? null,
    routeLabel: ride.routeLabel,
    routeColor: ride.color,
    routeColored: hasLineColor(ride.route, ride.routeLabel),
    transfer: ride.kind === 'transfer',
    previous: previousStop,
    untilNext: untilNextRide(ride.timestamp),
    label: isAuto.value || fixedRate.value < HOUR,
  })
  if (visit.n === 1 && !raining.value) announcement.value = `New stop: ${ride.stop.name}`
}

/** Replay judges recency against the replay time; the finished overview shows everything at full strength. */
const recencyAt = computed(() => (atEnd.value && !playing.value ? null : cursor.value))
/** Stop names on the map: only the current one while playing (with the "now" ring); paused or finished, the top stop so far with its count. */
const mapMode = computed(() => (playing.value ? 'playing' : atEnd.value ? 'reveal' : 'paused'))

const hourly = computed(() => {
  const values = byHour(ridesSoFar.value)
  return {
    data: { labels: Array.from({ length: 24 }, (_, hour) => formatHour(hour)), datasets: [{ data: values, backgroundColor: peakColors(values, theme.value), maxBarThickness: 18 }] },
    // Updates every frame during playback, so skip Chart.js's own transition animation.
    options: { ...cartesianOptions<'bar'>(theme.value, { xMaxTicks: 6 }), animation: false as const },
  }
})

// ---- Animation loop ----

let frame = 0
let last = 0
let boardedRefreshedAt = 0
let clockRefreshedAt = 0

function ensureLoop() {
  if (!frame) frame = requestAnimationFrame(tick)
}

function tick(time: number) {
  const dt = last ? (time - last) / 1000 : 0
  last = time
  now.value = time
  const wall = time / 1000

  if (playing.value && wall >= holdUntil) {
    const previous = cursor.value
    let next: number
    if (isAuto.value) {
      playhead = Math.min(schedule.value.total, playhead + dt)
      next = playhead >= schedule.value.total ? end.value : replayTimeAt(schedule.value, playhead)
    } else {
      next = Math.min(end.value, previous + fixedRate.value * dt)
    }
    for (const ride of rides.value) {
      if (ride.timestamp > next) break
      if (ride.timestamp <= previous) continue
      if (isRide(ride)) {
        boardedAt.value = time
        landRide(ride)
      }
    }
    cursor.value = next
    if (time - boardedRefreshedAt >= BOARDED_REFRESH_MS || next >= end.value) {
      boardedCursor.value = next
      boardedRefreshedAt = time
    }
    if (time - clockRefreshedAt >= CLOCK_REFRESH_MS || next >= end.value) {
      clockCursor.value = next
      clockRefreshedAt = time
    }
    if (next >= end.value) finish(wall)
  }

  applyCamera(wall)
  if (endRevealAt != null && wall >= endRevealAt) {
    endRevealAt = null
    const map = mapRef.value
    const from = map?.getCamera()
    const to = map?.cameraForAll()
    if (cameraActive.value && map && from && to) {
      if (reducedMotion.value) map.setCamera(to)
      else endGlide = { from, to, arc: arcFor(map.widthsBetween(from, to)), start: wall }
    }
  }
  frame = playing.value || blend || endGlide || endRevealAt != null ? requestAnimationFrame(tick) : 0
  if (!frame) last = 0
}

/** End of the replay: hold a moment, then pull back to show everywhere you went. */
function finish(wall: number) {
  playing.value = false
  finishedOnce.value = true
  mapRef.value?.finishEffects()
  current.value = null
  const top = stopsSoFar.value[0]
  announcement.value = `Replay finished: ${plural(stopsSoFar.value.length, 'stop')}${top ? `, most often ${top.stop.name}` : ''}.`
  endRevealAt = wall + END_HOLD_S
}

function toggle() {
  if (!playing.value && atEnd.value) rewind()
  playing.value = !playing.value
  if (playing.value) {
    endRevealAt = null
    // Starting from the very beginning: the first ride lands right away (playback only taps rides after the cursor).
    if (cursor.value === start.value) for (const ride of rides.value.filter((r) => r.timestamp === start.value && isRide(r))) landRide(ride)
    boardedAt.value = performance.now()
    if (isAuto.value) playhead = scheduleTimeAt(schedule.value, cursor.value)
    // Establishing shot: join the camera path before time starts moving.
    endGlide = null
    const establishing = blendIntoPath(ESTABLISH_S)
    if (establishing && !reducedMotion.value) holdUntil = wallSeconds() + establishing
  }
  ensureLoop()
}

/** Jump to a ride: ring its stop, show it on the Boarded line, glide there, keep playing if playing. */
function jumpTo(time: number | null) {
  if (time == null) return
  cursor.value = time
  boardedCursor.value = time
  clockCursor.value = time
  endRevealAt = null
  if (isAuto.value) playhead = scheduleTimeAt(schedule.value, time)
  const at = performance.now()
  boardedAt.value = at
  const ride = rides.value.find((r) => r.timestamp === time && isRide(r))
  if (ride) landRide(ride)
  endGlide = null
  blendIntoPath(JUMP_S)
  ensureLoop()
}

function rewind() {
  cursor.value = start.value
  // Set the clock and Boarded line too: when Play rewinds from the end, playing turns true in the
  // same tick, so the cursor watcher (which skips while playing) would leave them on the last ride.
  boardedCursor.value = start.value
  clockCursor.value = start.value
  playhead = 0
  current.value = null
  mapRef.value?.clearEffects()
  blend = null
  endGlide = null
}

function restart() {
  rewind()
  playing.value = false
  endRevealAt = null
  following.value = !reducedMotion.value
}

let scrubTimer = 0
function scrub(value: number[] | undefined) {
  if (!value) return
  cursor.value = value[0]
  playing.value = false
  endRevealAt = null
  blend = null
  endGlide = null
  if (isAuto.value) playhead = scheduleTimeAt(schedule.value, value[0])
  // When the drag rests, blend onto the camera path at that moment.
  window.clearTimeout(scrubTimer)
  scrubTimer = window.setTimeout(() => blendIntoPath(ESTABLISH_S), SCRUB_SETTLE_MS)
}

// Switching between Auto and a fixed speed keeps the current moment.
watch(speed, (value) => {
  if (value === 'auto') playhead = scheduleTimeAt(schedule.value, cursor.value)
  if (playing.value) blendIntoPath(0.6)
})

// Keyboard: Space plays/pauses, ← / → step between rides, F toggles follow, Home restarts.
// Ignored while typing or using a control that handles these keys itself (buttons, slider, inputs).
function onKey(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('input, textarea, select, button, [role="slider"], [contenteditable="true"], [role="dialog"]')) return
  if (event.key === ' ') toggle()
  else if (event.key === 'ArrowRight') jumpTo(nextRideTime.value)
  else if (event.key === 'ArrowLeft') jumpTo(previousRideTime.value)
  else if (event.key === 'f' || event.key === 'F') setFollowing(!following.value)
  else if (event.key === 'Home') restart()
  else return
  event.preventDefault()
}

onActivated(() => window.addEventListener('keydown', onKey))
onDeactivated(() => {
  playing.value = false
  blend = null
  endGlide = null
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div v-if="rides.length" class="space-y-10">
    <div>
      <div class="mb-3 flex items-center justify-between gap-3">
        <Segmented v-model="view" :options="[{ value: 'map', label: 'Map' }, { value: 'lines', label: 'Lines' }]" label="Replay view" />
        <span class="hidden min-w-0 flex-1 truncate text-right text-xs text-muted sm:block">{{ view === 'lines' ? 'Each line spans the stops you’ve boarded at' : 'Drag the map to look around; Follow rides picks it back up' }}</span>
        <!-- Auto speed indicator: beside the caption for the lines (it would cover their controls). -->
        <span v-if="speed === 'auto' && view === 'lines'" class="flex shrink-0 items-center gap-1.5 bg-band px-2.5 py-1 text-xs font-bold text-band-fg" aria-hidden="true">
          <span class="label text-hi">Auto</span>
          <span v-if="autoPhrase !== 'Ride by ride'">▸▸</span>
          <span>{{ autoPhrase }}</span>
        </span>
      </div>
      <div class="relative">
      <!-- Auto speed indicator, over the map. -->
      <div
        v-if="speed === 'auto' && view === 'map'"
        class="pointer-events-none absolute top-16 right-14 z-10 flex items-center gap-1.5 bg-band px-2.5 py-1 text-xs font-bold text-band-fg sm:top-3"
        aria-hidden="true"
      >
        <span class="label text-hi">Auto</span>
        <template v-if="autoPhrase !== 'Ride by ride'"><span>▸▸</span></template>
        <span>{{ autoPhrase }}</span>
      </div>
      <div v-show="view === 'map'" class="border-2 border-b-0 border-frame">
        <RideMap
          class="h-[min(56vh,480px)]"
          :stops="stopsSoFar"
          :routes-mode="routesMode"
          :route-numbers="routeNumbers"
          :stop-names="stopNames"
          :recency-at="recencyAt"
          :mode="mapMode"
          :paused="view !== 'map'"
          ref="mapRef"
          :fit-key="`${start}|${end}`"
          @user-move="setFollowing(false)"
        >
          <div class="absolute top-3 left-3 z-10 flex flex-wrap gap-2">
            <MapKey v-model:routes-mode="routesMode" v-model:route-numbers="routeNumbers" v-model:stop-names="stopNames" replay />
            <button
              type="button"
              class="btn min-h-10 px-3 text-xs"
              :class="following ? 'bg-band text-band-fg hover:bg-band-2' : 'bg-hi text-hi-fg hover:brightness-95'"
              :aria-pressed="following"
              title="Follow rides (F)"
              @click="setFollowing(!following)"
            >
              <IconFocus2 class="size-3.5" />
              {{ following ? 'Following' : 'Follow rides' }}
            </button>
          </div>
        </RideMap>
      </div>
      <div v-show="view === 'lines'" class="h-[min(56vh,480px)] min-h-72 overflow-hidden border-2 border-b-0 border-frame">
        <ReplayLines v-if="linesSoFar.some((r) => r.route)" :routes="linesSoFar" :rides="ridesSoFar" :current="current" :playing="playing" :finished="atEnd && !playing" />
        <div v-else class="flex h-full items-center justify-center text-sm text-muted">Press play to watch your lines grow.</div>
      </div>
      </div>

      <!-- Departure-board controls -->
      <div class="bg-band px-4 pt-4 pb-5 text-band-fg sm:px-6">
        <div class="flex items-center gap-4">
          <div class="flex shrink-0 items-center">
            <button
              type="button"
              class="btn size-10 p-0 text-band-muted hover:text-band-fg disabled:hover:text-band-muted"
              :disabled="previousRideTime == null"
              aria-label="Previous ride"
              title="Previous ride (←)"
              @click="jumpTo(previousRideTime)"
            >
              <IconPlayerSkipBackFilled class="size-5" />
            </button>
            <button type="button" class="flex size-14 items-center justify-center bg-hi text-hi-fg hover:brightness-95" :aria-label="playing ? 'Pause' : atEnd ? 'Replay from the start' : 'Play'" title="Play / pause (Space)" @click="toggle">
              <IconPlayerPauseFilled v-if="playing" class="size-6" />
              <IconPlayerPlayFilled v-else class="size-6 translate-x-0.5" />
            </button>
            <button
              type="button"
              class="btn size-10 p-0 text-band-muted hover:text-band-fg disabled:hover:text-band-muted"
              :disabled="nextRideTime == null"
              aria-label="Next ride"
              title="Next ride (→)"
              @click="jumpTo(nextRideTime)"
            >
              <IconPlayerSkipForwardFilled class="size-5" />
            </button>
          </div>
          <div class="min-w-0 flex-1">
            <!-- Departure-board slots: fixed widths so the time ticking over never moves the day or date. -->
            <div class="flex flex-wrap items-start gap-x-5 gap-y-2" aria-live="off">
              <div :title="clock.note || undefined">
                <p class="label text-band-muted">Time</p>
                <!-- Each character gets its own fixed cell, so a 1- or 2-digit hour never shifts anything. -->
                <p class="narrow flex items-baseline text-[22px] leading-none font-extrabold sm:text-[26px]" aria-hidden="true">
                  <span
                    v-for="(cell, i) in clock.cells"
                    :key="i"
                    class="inline-block text-center transition-colors"
                    :class="[cell.text === ':' ? 'w-[0.28em]' : 'w-[0.56em]', cell.dim ? 'text-band-muted/70' : '']"
                  >{{ cell.text }}</span>
                  <span class="ml-1 w-6 text-[13px] font-bold sm:text-sm" :class="clock.meridiem.dim ? 'text-band-muted/70' : 'text-band-muted'">{{ clock.meridiem.text }}</span>
                </p>
              </div>
              <div class="w-12 sm:w-14">
                <p class="label text-band-muted">Day</p>
                <p class="narrow text-[22px] leading-none font-extrabold sm:text-[26px]" aria-hidden="true">{{ clock.weekday }}</p>
              </div>
              <div class="w-[8.5rem] sm:w-[9.5rem]">
                <p class="label text-band-muted">Date</p>
                <p class="narrow num text-[22px] leading-none font-extrabold whitespace-nowrap sm:text-[26px]" aria-hidden="true">{{ clock.date }}</p>
              </div>
              <span class="sr-only">{{ clock.label }}</span>
            </div>
            <p class="sr-only" aria-live="polite">{{ announcement }}</p>
            <p class="mt-2.5 flex h-6 min-w-0 items-center gap-2 text-sm text-band-muted transition-opacity duration-500" :class="boardingFresh ? 'opacity-100' : 'opacity-0'">
              <template v-if="latest">
                <span class="label shrink-0 text-hi">{{ latest.kind }}</span>
                <RouteBullet v-if="latest.bullet" :bullet="latest.bullet" size="sm" />
                <span class="truncate text-band-fg">{{ latest.place }}</span>
                <span class="num shrink-0">· {{ latest.time }}</span>
                <span v-if="latest.isNew" class="label shrink-0 border border-current px-1 text-band-fg">New stop</span>
              </template>
              <span v-else>Press play to watch your trips appear in order.</span>
            </p>
          </div>
          <div class="hidden w-24 shrink-0 text-right sm:block">
            <p class="narrow num text-[36px] leading-none font-extrabold">{{ formatNumber(boardingsSoFar) }}</p>
            <p class="label text-band-muted">rides so far</p>
          </div>
          <button type="button" class="btn size-10 shrink-0 p-0 text-band-muted hover:text-band-fg" aria-label="Back to the start" title="Back to the start (Home)" @click="restart"><IconRotate class="size-5" /></button>
        </div>

        <SliderRoot :model-value="[cursor]" :min="start" :max="Math.max(end, start + 1)" :step="60000" aria-label="Replay position" class="relative mt-5 flex h-6 touch-none items-center select-none" @update:model-value="scrub">
          <SliderTrack class="relative h-2 grow bg-band-2">
            <SliderRange class="absolute h-full bg-hi" />
          </SliderTrack>
          <SliderThumb class="block size-6 rounded-full border-4 border-hi bg-band" />
        </SliderRoot>

        <div class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span class="label text-band-muted">Speed</span>
          <Segmented v-model="speed" :options="SPEEDS" label="Replay speed" tone="band" />
        </div>
        <!-- Viewing the sample: after a replay, offer their own. -->
        <div v-if="session.isSample && finishedOnce && atEnd && !playing" data-demo-hide class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-band-muted/30 pt-4 text-sm">
          <span class="font-bold">That was a sample rider.</span>
          <button type="button" class="btn-hi cursor-pointer px-3 py-1.5 text-sm" @click="pickFiles">Replay your own trips <IconArrowRight class="size-4" /></button>
        </div>
      </div>
    </div>

    <div class="grid gap-10 lg:grid-cols-3">
      <Section title="Routes so far">
        <RankList
          v-if="routesSoFar.length"
          :items="routesSoFar.map((r) => ({ key: r.key, label: r.route?.long || r.label, count: r.count, color: r.color, bullet: bulletFor(r.route, r.label, r.color) }))"
          :limit="6"
        />
        <EmptyState v-else title="No rides yet" body="Press play to watch them add up." />
      </Section>
      <Section title="Stops so far">
        <RankList v-if="stopsSoFar.length" :items="stopsSoFar.map((s) => ({ key: s.stop.id, label: s.stop.name, count: s.count, color: s.color }))" :limit="6" />
        <EmptyState v-else title="No stops yet" body="Press play to watch them add up." />
      </Section>
      <Section title="Departures so far">
        <div :key="redraw" class="h-56"><Bar :data="hourly.data" :options="hourly.options" /></div>
      </Section>
    </div>
  </div>
  <EmptyState v-else title="No rides in these dates" body="Try a wider date range." />
</template>
