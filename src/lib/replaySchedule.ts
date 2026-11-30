import { arcFor } from './cameraPath'
import { isRide, type Ride } from './stats'

/**
 * Auto replay is planned up front as a schedule of "beats", the way trip-replay features author a
 * timeline instead of negotiating it frame by frame. Each beat is one ride (or a cluster of rides
 * minutes apart) with:
 *   - a dwell: the clock holds at the ride's time while its stop rings, then
 *   - a travel: replay time eases (slow → fast → slow) through the gap to the next beat.
 * Gap length is compressed logarithmically so a 20-minute transfer, an overnight and a 6-month
 * break all stay distinguishable but none drags. Camera moves are part of the schedule: travel is
 * always long enough for the camera to leave after a ride's ring and arrive ARRIVE_LEAD_S before the
 * next ride, so every ring plays with the camera calm and nothing has to wait at runtime. Same rides in → same replay out.
 */

export type LngLat = [number, number]

const MINUTE = 60_000

/** Rides closer together than this play as one beat (e.g. tap on rail, then a transfer bus). */
export const CLUSTER_MS = 4 * MINUTE
export const DWELL_S = 0.7
/** Shorter dwell when every stop in the beat was visited in the last few beats (commute repeats). */
export const DWELL_REPEAT_S = 0.35
export const DWELL_EXTRA_PER_RIDE_S = 0.25
export const DWELL_EXTRA_MAX_S = 0.5
/** Travel seconds = GAP_BASE_S + GAP_K · log2(1 + gap / GAP_G0), capped at GAP_MAX_S. */
export const GAP_BASE_S = 0.5
export const GAP_K = 0.22
export const GAP_G0 = 15 * MINUTE
export const GAP_MAX_S = 3.6
/** A ride's ring (the pulse around its stop) lasts this long; the camera stays calm through it. */
export const RING_S = 1
/** Camera moves begin no earlier than this after a ring starts, easing out gently as the ring fades. */
export const RING_CALM_S = 0.8
/** Rides somewhere new (outside the usual area) ring at least this long, whatever the budget. */
export const NEW_PLACE_RING_S = 1.2
/** The camera finishes its move this long before the ride it's heading to, then rests. */
export const ARRIVE_LEAD_S = 0.6
/**
 * Replays longer than this are scaled down (to no less than BUDGET_FLOOR of their length). Only the
 * time between moves is scaled: camera moves keep their full length, so long histories play brisker
 * between rides but the camera never hurries.
 */
export const BUDGET_S = 390
export const BUDGET_FLOOR = 0.1
export const BEAT_FLOOR_S = 0.25
/** Camera moves last 1.4–4 s, longer for longer hops and bigger zoom changes. */
export const MOVE_MIN_S = 1.4
export const MOVE_MAX_S = 4
/** Comfortable peaks for a move (rest-to-rest ease): pan in screen widths/s, zoom in levels/s, acceleration in widths/s². */
export const PAN_MAX = 0.6
export const ZOOM_MAX = 0.9
export const ACCEL_MAX = 1.5
/** A rest-to-rest ease (smoother) peaks at 1.875× its average speed and 5.77·D/T² acceleration. */
const EASE_PEAK_SPEED = 1.875
const EASE_PEAK_ACCEL = 5.77
/** Frame widths (the square planning box) to screen widths, for a typical landscape map. */
const FRAME_TO_SCREEN = 0.6
/** Smallest area the follow camera frames (a neighborhood with some context). */
export const MIN_FRAME_KM = 5
/*
 * Camera shots are planned per day, the natural unit for people who commute: each day's stops make
 * its shot, and the camera only changes shot overnight, when the day's stops don't already sit
 * comfortably in the current view. Routine days hold still; new places and journeys move.
 */
/** The rider's usual area: the closest HOME_CORE_SHARE of stops from their last HOME_WINDOW_DAYS riding days. */
export const HOME_WINDOW_DAYS = 30
export const HOME_CORE_SHARE = 0.8
export const HOME_MIN_KM = 6
/** A day that leaves the usual area is shown together with it (a journey), if both fit in a view this wide. */
export const JOURNEY_MAX_KM = 80
/** Stay put when the next day's stops are inside the current view (minus this margin on each side)... */
export const HOLD_MARGIN = 0.08
/** ...unless the current view is more than this many times wider than the day needs (zoom back in). */
export const HOLD_MAX_ZOOM_OUT = 3.5
/** A stop this close to the view's edge (share of the view) counts as not comfortably visible. */
export const VISIBLE_MARGIN = 0.06
/**
 * Minimum shot lengths, in seconds of replay: any shot lasts MIN_SHOT_S, a shot lasts MIN_TIGHTEN_S
 * before the camera zooms back in, and a journey shot lingers JOURNEY_LINGER_S. (A stop that would
 * be off screen always moves the camera, widening the view instead when the shot is still young.)
 */
export const MIN_SHOT_S = 3
export const MIN_TIGHTEN_S = 5
export const JOURNEY_LINGER_S = 4
/** Before zooming in or heading home, look this far ahead (seconds, and riding days) for rides the wider view already covers. */
export const LOOKAHEAD_S = 4
export const LOOKAHEAD_DAYS = 8
/** Journeys get more time: heading out 1.3×, coming back 1.2×. */
export const JOURNEY_MOVE_SCALE = 1.3
export const RETURN_MOVE_SCALE = 1.2

export type Beat = {
  index: number
  /** Replay time (ms) of the beat's first ride. */
  t: number
  rides: Ride[]
  /** Distinct placed stops in this beat. */
  stops: LngLat[]
  /** Replay time to the next beat (0 for the last). */
  gapMs: number
  /** Stops to frame while travelling to the next beat, or null when the camera shouldn't move. */
  frame: LngLat[] | null
  /** The view the camera rests on while this beat plays (its day's shot). */
  sceneFrame: LngLat[] | null
  /** Camera move duration (seconds) for that travel; 0 when there's no move. */
  moveS: number
  /** Somewhere outside the usual area: rings longer so it can't be missed. */
  highlight: boolean
  /** Schedule seconds: beat starts, dwell ends (travel starts), beat ends. */
  realStart: number
  dwellEnd: number
  realEnd: number
}

export type Schedule = { beats: Beat[]; total: number }

export const smoother = (u: number) => u * u * u * (u * (6 * u - 15) + 10)
const clamp01 = (u: number) => Math.min(1, Math.max(0, u))

export function buildSchedule(allRides: Ride[]): Schedule {
  const beats = cluster(allRides.filter(isRide))
  const recent: Array<Set<string>> = []
  const base = beats.map((beat, i) => {
    const next = beats[i + 1]
    const keys = new Set(beat.stops.map(key))
    const repeat = keys.size > 0 && [...keys].every((k) => recent.some((set) => set.has(k)))
    recent.push(keys)
    if (recent.length > 10) recent.shift()
    beat.gapMs = next ? next.t - beat.t : 0
    const dwell = (repeat ? DWELL_REPEAT_S : DWELL_S) + Math.min(DWELL_EXTRA_MAX_S, (beat.rides.length - 1) * DWELL_EXTRA_PER_RIDE_S)
    const pace = next ? Math.min(GAP_MAX_S, GAP_BASE_S + GAP_K * Math.log2(1 + beat.gapMs / GAP_G0)) : 0
    return { dwell, pace }
  })

  // Lay out the final timing: scale only what isn't a camera move or a new place's ring.
  const layout = (f: number) =>
    beats.map((beat, i) => {
      const next = beats[i + 1]
      const dwell = beat.highlight ? Math.max(NEW_PLACE_RING_S, base[i].dwell) : base[i].dwell * f
      let travel = next ? base[i].pace * f : 0
      if (next && beat.moveS) travel = Math.max(travel, Math.max(dwell, RING_CALM_S) + beat.moveS + ARRIVE_LEAD_S - dwell)
      return { dwell: Math.max(dwell, BEAT_FLOOR_S - travel), travel }
    })
  const length = (parts: ReturnType<typeof layout>) => parts.reduce((sum, p) => sum + p.dwell + p.travel, 0)
  const fit = () => {
    if (length(layout(1)) <= BUDGET_S) return 1
    let lo = BUDGET_FLOOR
    let hi = 1
    for (let k = 0; k < 30; k += 1) {
      const mid = (lo + hi) / 2
      if (length(layout(mid)) > BUDGET_S) hi = mid
      else lo = mid
    }
    return lo
  }
  const startTimes = (parts: Array<{ dwell: number; travel: number }>) => {
    let at = 0
    return parts.map((p) => {
      const t = at
      at += p.dwell + p.travel
      return t
    })
  }

  // Plan shots in seconds a viewer actually sees: first on the pacing scaled to the budget, then
  // again on the timing that plan produces (moves and new places take time from everything else).
  const raw = base.reduce((sum, p) => sum + p.dwell + p.pace, 0)
  const estimate = raw > BUDGET_S ? Math.max(BUDGET_FLOOR, BUDGET_S / raw) : 1
  let times = startTimes(base.map((p) => ({ dwell: Math.max(BEAT_FLOOR_S, (p.dwell + p.pace) * estimate), travel: 0 })))
  let f = 1
  for (let pass = 0; pass < 2; pass += 1) {
    for (const beat of beats) Object.assign(beat, { frame: null, sceneFrame: null, moveS: 0, highlight: false })
    planShots(beats, times)
    f = fit()
    times = startTimes(layout(f))
  }
  let clock = 0
  layout(f).forEach(({ dwell, travel }, i) => {
    const beat = beats[i]
    beat.realStart = clock
    beat.dwellEnd = clock + dwell
    beat.realEnd = beat.dwellEnd + travel
    clock = beat.realEnd
  })
  return { beats, total: clock }
}

function cluster(rides: Ride[]): Beat[] {
  const beats: Beat[] = []
  let lastTime = -Infinity
  for (const ride of rides) {
    const current = beats.at(-1)
    if (!current || ride.timestamp - lastTime >= CLUSTER_MS) {
      beats.push({ index: beats.length, t: ride.timestamp, rides: [ride], stops: [], gapMs: 0, frame: null, sceneFrame: null, moveS: 0, highlight: false, realStart: 0, dwellEnd: 0, realEnd: 0 })
    } else {
      current.rides.push(ride)
    }
    lastTime = ride.timestamp
  }
  for (const beat of beats) beat.stops = unique(beat.rides.flatMap((ride) => (ride.stop ? [[ride.stop.lon, ride.stop.lat] as LngLat] : [])))
  return beats
}

/**
 * Choose each day's shot and mark the overnight camera moves. `times` are each beat's estimated
 * start (seconds). Sets `sceneFrame` on every beat, `highlight` on rides outside the usual area, and
 * `frame`/`moveS` on the last beat of a day when the next day needs a different view.
 */
export function planShots(beats: Beat[], times: number[] = beats.map((_, i) => i)) {
  type Day = { first: number; last: number; stops: LngLat[]; visits: LngLat[] }
  const days: Day[] = []
  for (const beat of beats) {
    const dateKey = beat.rides[0].dateKey
    const day = days.at(-1)
    const visits = beat.rides.flatMap((ride) => (ride.stop ? [[ride.stop.lon, ride.stop.lat] as LngLat] : []))
    if (day && beats[day.first].rides[0].dateKey === dateKey) {
      day.last = beat.index
      day.visits.push(...visits)
      day.stops = unique([...day.stops, ...visits])
    } else {
      days.push({ first: beat.index, last: beat.index, stops: unique(visits), visits })
    }
  }

  const fits = (points: LngLat[]) => frameKm(points) <= JOURNEY_MAX_KM
  /** Days coming up soon after `d` (within LOOKAHEAD_DAYS riding days and LOOKAHEAD_S seconds). */
  const upcoming = (d: number) => {
    const until = times[days[d].first] + LOOKAHEAD_S
    return days.slice(d + 1, d + 1 + LOOKAHEAD_DAYS).filter((day) => day.stops.length && times[day.first] <= until)
  }

  let camera: LngLat[] | null = null
  let shotStart = 0
  let shotIsJourney = false
  const recentVisits: LngLat[][] = []
  days.forEach((day, d) => {
    if (day.stops.length) {
      const home = recentVisits.length ? homeCore(recentVisits.flat()) : null
      const homeView = home ? viewBox(home, HOME_MIN_KM) : null
      const away = (stop: LngLat) => Boolean(homeView && !inside(stop, homeView, 0))
      const journey = day.stops.some(away)
      if (journey) {
        for (let i = day.first; i <= day.last; i += 1) beats[i].highlight = beats[i].stops.some(away)
      }
      let shot = day.stops
      if (journey && home && fits([...home, ...day.stops])) shot = unique([...home, ...day.stops])

      const t = times[day.first]
      if (!camera) {
        camera = shot
        shotStart = t
        shotIsJourney = journey
      } else if (!holds(camera, shot)) {
        const current: LngLat[] = camera
        const visible = shot.every((stop) => inside(stop, viewBox(current), VISIBLE_MARGIN))
        const tightening = frameKm(shot) < frameKm(current)
        const minimum = shotIsJourney ? JOURNEY_LINGER_S : tightening ? MIN_TIGHTEN_S : MIN_SHOT_S
        const young = t - shotStart < minimum
        // Zooming in (or heading home) only to leave again soon: keep the wider view.
        const leavingAgain =
          tightening && upcoming(d).some((next) => next.stops.some((stop) => inside(stop, viewBox(current), VISIBLE_MARGIN) && !inside(stop, viewBox(shot), HOLD_MARGIN)))
        if (!visible || (!young && !leavingAgain)) {
          // A stop would be off screen in a shot that's still young: widen rather than cut away.
          if (!visible && young && fits([...current, ...shot])) shot = unique([...current, ...shot])
          // Trips close together share one view.
          if (journey) {
            for (const next of upcoming(d)) {
              if (!next.stops.some(away)) continue
              const both = unique([...shot, ...next.stops])
              if (fits(both)) shot = both
            }
          }
          const scale = journey ? JOURNEY_MOVE_SCALE : shotIsJourney ? RETURN_MOVE_SCALE : 1
          const transition = beats[day.first - 1]
          transition.frame = shot
          transition.moveS = Math.min(MOVE_MAX_S * scale, moveDuration(current, shot) * scale)
          camera = shot
          shotStart = t
          shotIsJourney = journey
        }
      }
      recentVisits.push(day.visits)
      if (recentVisits.length > HOME_WINDOW_DAYS) recentVisits.shift()
    }
    for (let i = day.first; i <= day.last; i += 1) beats[i].sceneFrame = camera
  })
}

/** The closest HOME_CORE_SHARE of visits to their median point: where the rider usually is. */
function homeCore(visits: LngLat[]): LngLat[] {
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]
  const center: LngLat = [median(visits.map((v) => v[0])), median(visits.map((v) => v[1]))]
  const sorted = [...visits].sort((a, b) => haversineKm(center, a) - haversineKm(center, b))
  return unique(sorted.slice(0, Math.max(1, Math.ceil(sorted.length * HOME_CORE_SHARE))))
}

/** Keep the current shot when the day's stops sit inside it (with a margin) and it isn't far too wide. */
function holds(current: LngLat[], next: LngLat[]) {
  const box = viewBox(current)
  return next.every((stop) => inside(stop, box, HOLD_MARGIN)) && frameKm(current) / frameKm(next) <= HOLD_MAX_ZOOM_OUT
}

function inside([lon, lat]: LngLat, box: ReturnType<typeof viewBox>, margin: number) {
  const dLon = (box.maxLon - box.minLon) * margin
  const dLat = (box.maxLat - box.minLat) * margin
  return lon >= box.minLon + dLon && lon <= box.maxLon - dLon && lat >= box.minLat + dLat && lat <= box.maxLat - dLat
}

/**
 * How long a move takes: 1.2 + 0.55·log2(1 + distance in frame widths) + 0.45 per zoom level, and at
 * least long enough that a rest-to-rest ease stays under the pan, zoom and acceleration limits.
 */
export function moveDuration(from: LngLat[] | null, to: LngLat[]) {
  if (!from) return MOVE_MIN_S
  const d = haversineKm(center(from), center(to)) / frameKm(from)
  const zoom = Math.abs(Math.log2(frameKm(to) / frameKm(from)))
  const pan = d * FRAME_TO_SCREEN
  const seconds = Math.max(
    1.2 + 0.55 * Math.log2(1 + d) + 0.45 * zoom,
    (EASE_PEAK_SPEED * (zoom + 2 * arcFor(d))) / ZOOM_MAX,
    (EASE_PEAK_SPEED * pan) / PAN_MAX,
    Math.sqrt((EASE_PEAK_ACCEL * pan) / ACCEL_MAX),
  )
  return Math.min(MOVE_MAX_S, Math.max(MOVE_MIN_S, seconds))
}

/** Schedule seconds → replay time (ms). */
export function replayTimeAt(schedule: Schedule, seconds: number) {
  const { beats } = schedule
  if (!beats.length) return 0
  const beat = beats[beatIndexAt(schedule, seconds)]
  if (seconds <= beat.dwellEnd || beat.realEnd <= beat.dwellEnd) return beat.t
  const u = clamp01((seconds - beat.dwellEnd) / (beat.realEnd - beat.dwellEnd))
  return beat.t + beat.gapMs * smoother(u)
}

/** Replay time (ms) → schedule seconds; the inverse of replayTimeAt, for scrubbing and jumps. */
export function scheduleTimeAt(schedule: Schedule, time: number) {
  const { beats } = schedule
  if (!beats.length || time <= beats[0].t) return 0
  let lo = 0
  let hi = beats.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (beats[mid].t <= time) lo = mid
    else hi = mid - 1
  }
  const beat = beats[lo]
  if (time <= beat.t || !beat.gapMs) return beat.realStart
  const target = Math.min(1, (time - beat.t) / beat.gapMs)
  let a = 0
  let b = 1
  for (let i = 0; i < 14; i += 1) {
    const m = (a + b) / 2
    if (smoother(m) < target) a = m
    else b = m
  }
  return beat.dwellEnd + ((a + b) / 2) * (beat.realEnd - beat.dwellEnd)
}

/** Index of the beat playing at the given schedule second. */
export function beatIndexAt(schedule: Schedule, seconds: number) {
  const { beats } = schedule
  let lo = 0
  let hi = beats.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (beats[mid].realStart <= seconds) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** The camera move belonging to a beat's travel, in schedule seconds (null when there's none). */
export function moveWindow(beat: Beat) {
  if (!beat.frame || !beat.moveS) return null
  const earliest = Math.max(beat.dwellEnd, beat.realStart + RING_CALM_S)
  const end = Math.max(earliest, beat.realEnd - ARRIVE_LEAD_S)
  return { start: Math.max(earliest, end - beat.moveS), end }
}

/** Human description of a gap for the Auto chip: "Ride by ride", "Skipping 9 days", "Skipping 5 months". */
export function gapPhrase(gapMs: number) {
  const days = gapMs / (24 * 60 * MINUTE)
  const skip = (n: number, unit: string) => `Skipping ${n} ${unit}${n === 1 ? '' : 's'}`
  if (days < 2) return 'Ride by ride'
  if (days < 14) return skip(Math.round(days), 'day')
  if (days < 61) return skip(Math.round(days / 7), 'week')
  if (days < 730) return skip(Math.round(days / 30.44), 'month')
  return skip(Math.round(days / 365.25), 'year')
}

// ---- Geometry (approximate; good enough at city scale) ----

const key = ([lon, lat]: LngLat) => `${lon.toFixed(5)},${lat.toFixed(5)}`

function unique(points: LngLat[]) {
  const seen = new Map<string, LngLat>()
  for (const point of points) seen.set(key(point), point)
  return [...seen.values()]
}

function bounds(points: LngLat[]) {
  return {
    minLon: Math.min(...points.map((p) => p[0])),
    maxLon: Math.max(...points.map((p) => p[0])),
    minLat: Math.min(...points.map((p) => p[1])),
    maxLat: Math.max(...points.map((p) => p[1])),
  }
}

function center(points: LngLat[]): LngLat {
  const b = bounds(points)
  return [(b.minLon + b.maxLon) / 2, (b.minLat + b.maxLat) / 2]
}

/** Width of the area a frame shows: the stops' extent with padding, at least MIN_FRAME_KM. */
export function frameKm(points: LngLat[]) {
  const b = bounds(points)
  const width = haversineKm([b.minLon, b.minLat], [b.maxLon, b.minLat])
  const height = haversineKm([b.minLon, b.minLat], [b.minLon, b.maxLat])
  return Math.max(MIN_FRAME_KM, Math.max(width, height) * 1.4)
}

/**
 * The area a shot must show: its stops' box grown to frameKm around their center. The camera frames
 * this whole box (not just the stops), so what the plan treats as visible really is on screen.
 */
export function shotArea(points: LngLat[]): LngLat[] {
  const box = viewBox(points)
  return [
    [box.minLon, box.minLat],
    [box.maxLon, box.maxLat],
  ]
}

/** The lon/lat box a frame shows, grown to frameKm (or `minKm`) around its center. */
function viewBox(points: LngLat[], minKm = 0) {
  const [lon, lat] = center(points)
  const halfKm = Math.max(minKm, frameKm(points)) / 2
  const dLat = halfKm / 111.32
  const dLon = halfKm / (111.32 * Math.cos((lat * Math.PI) / 180))
  return { minLon: lon - dLon, maxLon: lon + dLon, minLat: lat - dLat, maxLat: lat + dLat }
}

export function haversineKm([lon1, lat1]: LngLat, [lon2, lat2]: LngLat) {
  const rad = Math.PI / 180
  const dLat = (lat2 - lat1) * rad
  const dLon = (lon2 - lon1) * rad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(a))
}
