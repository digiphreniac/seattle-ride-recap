/**
 * Replay's moment-to-moment map effects, kept in one tiny GeoJSON source so the big stop and route
 * sources never change per frame. Rules (docs/map-design-spec.md):
 *  - exactly one "now": a fixed-size ink reticle (ring + four ticks: a shape no data uses, and the
 *    same size at every stop so it never reads as ride count) "locks on" at each tap and then holds
 *    still until the next tap, with the stop's name on a dark plate beside it. At the next tap the
 *    old one fades out and the new one locks on (never glides: that would imply a path)
 *  - first visits scale in and send out one thin ring from the reticle; repeats get only the lock-on
 *  - every per-tap effect ends by the next tap, fading over 100 ms rather than vanishing
 *  - rain mode (more than 3 taps in a rolling second): only the reticle, snapping into place, so fast
 *    speeds read as weather instead of strobing (and stay within WCAG 2.3.1)
 *  - reduced motion: the same states, cross-faded, with no scaling or expanding
 */

import type { Stop } from '../../lib/transit-data'

export type LonLat = [number, number]

/** What Replay tells the map about a ride as it lands. */
export type ReplayTap = {
  stop: Stop
  /** Rides at this stop including this one. */
  count: number
  routeId: string | null
  routeLabel: string
  routeColor: string
  routeColored: boolean
  transfer: boolean
  previous: Stop | null
  untilNext: number | null
  label: boolean
}



export type FxTap = {
  stopId: string
  at: LonLat
  /** Base radius of the stop's tier at zoom 13.5 (rail included). */
  radius: number
  rail: boolean
  name: string
  firstVisit: boolean
  /** The previous tap's stop, for a transfer connector. */
  previous?: { stopId: string; at: LonLat } | null
  transfer: boolean
  /** Wall-clock ms until the next tap, when known. */
  untilNext: number | null
  /** Show the current stop's name (off at fast fixed speeds). */
  label: boolean
  /** The boarded route's stub near this stop, shown at full strength for the hold. */
  stub?: { pieces: Array<{ coordinates: LonLat[]; opacity: number }>; color: string } | null
}

/** The reticle locks on: scales 1.5× → 1× while fading in. */
export const ARRIVE_MS = 260
export const ARRIVE_SCALE = 1.5
/** The previous reticle and plate fade out this fast when the next ride lands. */
export const LEAVE_MS = 120
/** Reduced motion: a plain cross-fade. */
export const CROSSFADE_MS = 150
export const LABEL_IN_MS = 160
/** How long per-tap extras (transfer connector, highlighted stub) stay before fading. */
export const HOLD_MS = 700
export const APPEAR_MS = 250
/** First visits: a thin ring grows from the reticle (13 px) to 34 px while fading out. */
export const EXPAND_MS = 600
export const EXPAND_FROM_PX = 13
export const EXPAND_TO_PX = 34
export const CUT_FADE_MS = 100
export const END_FADE_MS = 400
export const CONNECTOR_MAX_KM = 2
export const RAIN_TAPS_PER_SECOND = 3
export const EFFECT_GAP_MS = 500

const easeOutCubic = (u: number) => 1 - (1 - u) ** 3
const easeOutQuad = (u: number) => 1 - (1 - u) ** 2
const clamp01 = (u: number) => Math.min(1, Math.max(0, u))

type Timed = { t0: number; end: number }
type Now = { stopId: string; at: LonLat; t0: number; rain: boolean; fadeFrom?: number }

type Feature = { type: 'Feature'; geometry: { type: 'Point'; coordinates: LonLat } | { type: 'LineString'; coordinates: LonLat[] }; properties: Record<string, unknown> }

/** Labels fade out a touch slower than the other extras (they're bigger). */
const labelFade = (item: object) => ('name' in item ? LEAVE_MS : CUT_FADE_MS)

function km([lon1, lat1]: LonLat, [lon2, lat2]: LonLat) {
  const dx = (lon2 - lon1) * 111.32 * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180)
  const dy = (lat2 - lat1) * 110.54
  return Math.hypot(dx, dy)
}

export class MapFx {
  private now: Now | null = null
  /** The previous reticle, fading out. */
  private leaving: { at: LonLat; t0: number; duration: number } | null = null
  private rings: Array<Timed & { at: LonLat }> = []
  private appearing: Array<Timed & { stopId: string; at: LonLat; radius: number; rail: boolean }> = []
  private connector: (Timed & { from: LonLat; to: LonLat }) | null = null
  private label: (Timed & { at: LonLat; radius: number; name: string }) | null = null
  private stub: (Timed & { pieces: Array<{ coordinates: LonLat[]; opacity: number }>; color: string }) | null = null
  private tapTimes: number[] = []
  private lastEffect = new Map<string, number>()

  private options: { reducedMotion: () => boolean }

  constructor(options: { reducedMotion: () => boolean }) {
    this.options = options
  }

  /** A ride lands at a stop. Returns whether rain mode is on. */
  tap(tap: FxTap, wall: number) {
    this.tapTimes = [...this.tapTimes.filter((t) => wall - t < 1000), wall]
    const rain = this.tapTimes.length > RAIN_TAPS_PER_SECOND
    const reduced = this.options.reducedMotion()
    const hold = Math.min(HOLD_MS, tap.untilNext ?? HOLD_MS)
    const effectEnd = wall + (rain ? 0 : ARRIVE_MS) + hold

    // Everything from the previous tap ends now (fading out), so there's only ever one "now".
    for (const item of [...this.rings, this.connector, this.label, this.stub]) if (item && item.end > wall) item.end = wall
    if (this.now && !rain) this.leaving = { at: this.now.at, t0: wall, duration: reduced ? CROSSFADE_MS : LEAVE_MS }
    else this.leaving = null
    this.now = { stopId: tap.stopId, at: tap.at, t0: wall, rain }

    const recent = wall - (this.lastEffect.get(tap.stopId) ?? -Infinity) < EFFECT_GAP_MS
    if (rain || recent) return rain
    this.lastEffect.set(tap.stopId, wall)

    if (tap.firstVisit && !reduced) {
      this.appearing.push({ stopId: tap.stopId, at: tap.at, radius: tap.radius, rail: tap.rail, t0: wall, end: wall + APPEAR_MS })
      this.rings = [...this.rings.filter((ring) => wall < ring.end + CUT_FADE_MS).slice(-1), { at: tap.at, t0: wall, end: wall + EXPAND_MS }]
    }
    const previous = tap.previous
    if (tap.transfer && previous && previous.stopId !== tap.stopId && km(previous.at, tap.at) <= CONNECTOR_MAX_KM) {
      this.connector = { from: previous.at, to: tap.at, t0: wall, end: effectEnd }
    }
    if (tap.label) {
      // The name plate stays with the reticle until the next ride.
      this.label = { at: tap.at, radius: tap.radius, name: tap.name, t0: wall, end: Infinity }
    }
    if (tap.stub?.pieces.length) this.stub = { ...tap.stub, t0: wall, end: effectEnd }
    return rain
  }

  /** The end of the replay: the "now" ring fades out and everything else clears. */
  finish(wall: number) {
    if (this.now) this.now.fadeFrom = wall
    for (const item of [...this.rings, this.connector, this.label, this.stub]) if (item && item.end > wall) item.end = wall
  }

  clear() {
    this.now = null
    this.leaving = null
    this.rings = []
    this.appearing = []
    this.connector = null
    this.label = null
    this.stub = null
    this.tapTimes = []
    this.lastEffect.clear()
  }

  /** The stop the "now" target is on, if any. */
  nowStopId() {
    return this.now && this.now.fadeFrom == null ? this.now.stopId : null
  }

  /** Stops still scaling in (drawn here, hidden from the stop layer until they land). */
  appearingIds(wall: number) {
    return new Set(this.appearing.filter((item) => wall < item.end).map((item) => item.stopId))
  }

  /** True while anything is still changing. */
  active(wall: number) {
    const now = this.now
    const nowMoving = now && (now.fadeFrom != null ? wall < now.fadeFrom + END_FADE_MS : wall < now.t0 + Math.max(ARRIVE_MS, LABEL_IN_MS, CROSSFADE_MS))
    const leaving = this.leaving && wall < this.leaving.t0 + this.leaving.duration
    const fading = (item: Timed | null) => item != null && Number.isFinite(item.end) && wall < item.end + labelFade(item)
    return Boolean(nowMoving || leaving || this.appearing.some((a) => wall < a.end) || this.rings.some(fading) || fading(this.connector) || fading(this.label) || fading(this.stub))
  }

  /** The effect features at this moment. */
  features(wall: number): Feature[] {
    const out: Feature[] = []
    const reduced = this.options.reducedMotion()
    const fadeOut = (item: Timed) => (wall <= item.end ? 1 : 1 - clamp01((wall - item.end) / labelFade(item)))
    const point = (at: LonLat, properties: Record<string, unknown>): Feature => ({ type: 'Feature', geometry: { type: 'Point', coordinates: at }, properties })

    if (this.stub && fadeOut(this.stub) > 0) {
      const strength = fadeOut(this.stub)
      for (const piece of this.stub.pieces) {
        out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: piece.coordinates }, properties: { kind: 'stub', color: this.stub.color, opacity: piece.opacity * strength } })
      }
    }
    if (this.connector && fadeOut(this.connector) > 0) {
      out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [this.connector.from, this.connector.to] }, properties: { kind: 'connector', opacity: 0.6 * fadeOut(this.connector) } })
    }
    this.appearing = this.appearing.filter((item) => wall < item.end)
    for (const item of this.appearing) {
      out.push(point(item.at, { kind: 'appear', r: item.radius * easeOutCubic(clamp01((wall - item.t0) / APPEAR_MS)), rail: item.rail }))
    }
    this.rings = this.rings.filter((ring) => wall < ring.end + CUT_FADE_MS)
    for (const ring of this.rings) {
      const u = clamp01((wall - ring.t0) / EXPAND_MS)
      const e = easeOutQuad(u)
      const opacity = 0.6 * (1 - e) * fadeOut(ring)
      if (opacity > 0) out.push(point(ring.at, { kind: 'ring', px: EXPAND_FROM_PX + (EXPAND_TO_PX - EXPAND_FROM_PX) * e, opacity }))
    }

    if (this.leaving) {
      const u = clamp01((wall - this.leaving.t0) / this.leaving.duration)
      if (u < 1) out.push(point(this.leaving.at, { kind: 'now', scale: 1, opacity: 1 - u }))
      else this.leaving = null
    }
    const now = this.now
    if (now) {
      let scale = 1
      let opacity = 1
      const t = wall - now.t0
      if (reduced) opacity = clamp01(t / CROSSFADE_MS)
      else if (!now.rain && t < ARRIVE_MS) {
        const e = easeOutCubic(clamp01(t / ARRIVE_MS))
        scale = ARRIVE_SCALE + (1 - ARRIVE_SCALE) * e
        opacity = e
      }
      if (now.fadeFrom != null) opacity *= 1 - clamp01((wall - now.fadeFrom) / END_FADE_MS)
      if (opacity > 0) out.push(point(now.at, { kind: 'now', scale, opacity }))
    }

    if (this.label && fadeOut(this.label) > 0) {
      const fadeIn = clamp01((wall - this.label.t0) / (reduced ? CROSSFADE_MS : LABEL_IN_MS))
      out.push(point(this.label.at, { kind: 'label', name: this.label.name, r: this.label.radius, opacity: fadeIn * fadeOut(this.label) }))
    }
    return out
  }
}
