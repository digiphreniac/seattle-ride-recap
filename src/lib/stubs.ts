/**
 * Route "stubs": the stretch of a route the rider used, drawn from what taps can tell us.
 *
 * ORCA only records where you tapped on, not where you got off or which way you went. So each
 * route is drawn solid between the outermost stops where you tapped on it (the E Line from your
 * northernmost stop to your southernmost), then fades out gradually over the next FADE_STOPS stops
 * of the route in each direction, saying "you probably rode on from here; we don't know how far".
 * Measuring in stops means an express route fades over a longer distance than a local one.
 */

export type LonLat = [number, number]

/** The fade runs from the outermost stop to this many of the route's stops beyond it. */
export const FADE_STOPS = 5
/** Fade length when the route's stops aren't known, and the limits on any fade. */
export const FADE_FALLBACK_M = 1800
export const FADE_MIN_M = 500
export const FADE_MAX_M = 4000
/** The fade is drawn as this many equal steps, from nearly solid to nearly clear. */
export const FADE_STEP_COUNT = 10
/** Route stops within this distance of the shape count as on it. */
export const ROUTE_STOP_SNAP_M = 60
/** Fallback snap for stations set back from their line (e.g. a rail platform under a plaza). */
export const SNAP_FALLBACK_M = 200
/** A stop counts toward a variant's span when it's this close (covers one-way couplets a block apart). */
export const COVER_M = 150

export type StubPiece = { coordinates: LonLat[]; opacity: number; core: boolean }
export type Stub = {
  routeId: string
  /** Stops whose taps made this stub. */
  stopIds: string[]
  /** Solid middle first, then the fading ends. */
  pieces: StubPiece[]
}

export type StubRequest = { stopId: string; lon: number; lat: number }

type Variant = { points: Array<{ x: number; y: number }>; coords: LonLat[]; cumulative: number[]; length: number }

const M_PER_DEG_LAT = 110_540
const LAT0 = 47.5
const M_PER_DEG_LON = 111_320 * Math.cos((LAT0 * Math.PI) / 180)
const toXY = ([lon, lat]: LonLat) => ({ x: lon * M_PER_DEG_LON, y: lat * M_PER_DEG_LAT })

function prepare(line: LonLat[]): Variant {
  const points = line.map(toXY)
  const cumulative = [0]
  for (let i = 1; i < points.length; i += 1) {
    cumulative.push(cumulative[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y))
  }
  return { points, coords: line, cumulative, length: cumulative.at(-1) ?? 0 }
}

/** Distance from a point to a variant, and how far along the variant the closest point is. */
export function project(variant: { points: Array<{ x: number; y: number }>; cumulative: number[] }, at: LonLat) {
  const p = toXY(at)
  let best = { distance: Infinity, along: 0 }
  for (let i = 1; i < variant.points.length; i += 1) {
    const a = variant.points[i - 1]
    const b = variant.points[i]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0
    const distance = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
    if (distance < best.distance) best = { distance, along: variant.cumulative[i - 1] + t * Math.sqrt(len2) }
  }
  return best
}

/** The part of a variant between two distances along it. */
function slice(variant: Variant, from: number, to: number): LonLat[] {
  const { coords, cumulative } = variant
  const at = (d: number): LonLat => {
    let i = 1
    while (i < cumulative.length - 1 && cumulative[i] < d) i += 1
    const span = cumulative[i] - cumulative[i - 1] || 1
    const t = Math.max(0, Math.min(1, (d - cumulative[i - 1]) / span))
    return [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t]
  }
  const out: LonLat[] = [at(from)]
  for (let i = 0; i < cumulative.length; i += 1) if (cumulative[i] > from && cumulative[i] < to) out.push(coords[i])
  out.push(at(to))
  return out
}

/** The solid span between the outermost stops, then gradual fades beyond each end. */
function pieces(variant: Variant, first: number, last: number, fadeBefore: number, fadeAfter: number): StubPiece[] {
  const out: StubPiece[] = []
  if (last - first > 1) out.push({ coordinates: slice(variant, first, last), opacity: 1, core: true })
  for (let k = 0; k < FADE_STEP_COUNT; k += 1) {
    const opacity = 1 - (k + 0.5) / FADE_STEP_COUNT
    const before = [first - (fadeBefore * (k + 1)) / FADE_STEP_COUNT, first - (fadeBefore * k) / FADE_STEP_COUNT].map((d) => Math.max(0, d))
    const after = [last + (fadeAfter * k) / FADE_STEP_COUNT, last + (fadeAfter * (k + 1)) / FADE_STEP_COUNT].map((d) => Math.min(variant.length, d))
    if (before[1] - before[0] > 0.5) out.push({ coordinates: slice(variant, before[0], before[1]), opacity, core: false })
    if (after[1] - after[0] > 0.5) out.push({ coordinates: slice(variant, after[0], after[1]), opacity, core: false })
  }
  return out
}

/** How far the fade runs past `from` (in `direction` ±1): to the FADE_STOPS-th route stop beyond it. */
function fadeLength(stopsAlong: number[] | null, from: number, direction: 1 | -1) {
  if (!stopsAlong) return FADE_FALLBACK_M
  const beyond = stopsAlong
    .map((along) => (along - from) * direction)
    .filter((distance) => distance > 30)
    .sort((a, b) => a - b)
  if (!beyond.length) return FADE_MIN_M
  const distance = beyond[Math.min(FADE_STOPS, beyond.length) - 1]
  return Math.min(FADE_MAX_M, Math.max(FADE_MIN_M, distance))
}

/**
 * Stubs for one route: as few spans as possible, each from the outermost stop to the outermost stop.
 * `lines` are the route's shape variants (every direction and branch). The variant that passes near
 * the most of the rider's stops takes all of them, even across a one-way couplet where the two
 * directions run a block apart (COVER_M); stops only another variant reaches (a branch) get their
 * own span on it.
 */
export function routeStubs(routeId: string, lines: LonLat[][], stops: StubRequest[], routeStops?: LonLat[]): Stub[] {
  const variants = lines.filter((line) => line.length > 1).map(prepare)
  if (!variants.length) return []
  let remaining = stops
    .map((stop) => {
      const hits = variants.map((variant) => project(variant, [stop.lon, stop.lat]))
      const nearest = Math.min(...hits.map((hit) => hit.distance))
      return { stop, hits, reach: Math.max(COVER_M, nearest + 20), nearest }
    })
    .filter((entry) => entry.nearest <= SNAP_FALLBACK_M)

  const stubs: Stub[] = []
  while (remaining.length) {
    // The variant that covers the most remaining stops (the longer one on a tie).
    let best = 0
    let bestCount = -1
    variants.forEach((variant, i) => {
      const count = remaining.filter((entry) => entry.hits[i].distance <= entry.reach).length
      if (count > bestCount || (count === bestCount && variant.length > variants[best].length)) {
        best = i
        bestCount = count
      }
    })
    const covered = remaining.filter((entry) => entry.hits[best].distance <= entry.reach)
    const along = covered.map((entry) => entry.hits[best].along)
    const variant = variants[best]
    const first = Math.min(...along)
    const last = Math.max(...along)
    // The route's own stops along this variant, so the fade can be measured in stops.
    const stopsAlong = routeStops?.length
      ? routeStops.map((at) => project(variant, at)).filter((hit) => hit.distance <= ROUTE_STOP_SNAP_M).map((hit) => hit.along)
      : null
    const fadeBefore = fadeLength(stopsAlong, first, -1)
    const fadeAfter = fadeLength(stopsAlong, last, 1)
    stubs.push({ routeId, stopIds: covered.map((entry) => entry.stop.stopId), pieces: pieces(variant, first, last, fadeBefore, fadeAfter) })
    remaining = remaining.filter((entry) => !covered.includes(entry))
  }
  return stubs
}
