/**
 * The map's one designed encoding (see docs/map-design-spec.md, gitignored):
 *  - position = where you tapped; size (3 absolute tiers) = how often; shape = rail station vs bus stop
 *  - hue = route identity, only on route lines and bullets (stops are neutral ink)
 *  - "now" (Replay) = a fixed-size ink reticle plus the stop name on a dark plate: no hue, no shape any data uses
 *  - the gray "past" token = not in the last 30 days (Replay)
 */

export type RoutesMode = 'near' | 'whole' | 'off'

export const ROUTES_MODES: Array<{ value: RoutesMode; label: string }> = [
  { value: 'near', label: 'Between my stops' },
  { value: 'whole', label: 'Whole routes' },
  { value: 'off', label: 'Off' },
]

export type MapTokens = { ink: string; page: string; past: string; busLine: string; dark: boolean }

export function mapTokens(dark: boolean): MapTokens {
  return dark
    ? { ink: '#F2F2F2', page: '#0C0C0C', past: '#8A8A8A', busLine: '#8B95A3', dark }
    : { ink: '#111111', page: '#FFFFFF', past: '#767676', busLine: '#5F6B7A', dark }
}

/** Stop size tiers by rides at the stop (absolute, so a dot never changes because of future rides). */
export const TIERS = [
  { min: 1, radius: 3, label: '1 ride' },
  { min: 2, radius: 4.5, label: '2–9' },
  { min: 10, radius: 6.5, label: '10+' },
] as const

export function tierFor(count: number) {
  let tier = 0
  TIERS.forEach((t, i) => {
    if (count >= t.min) tier = i
  })
  return tier
}

/** Rail stations are a ring this much larger than a bus stop of the same tier. */
export const RAIL_EXTRA_PX = 1
/** Sizes are given at zoom 13.5 and shrink to this share at zoom 8. */
export const ZOOM_SHRINK = 0.6
/** GTFS route types drawn as rail (stations are rings, lines are context). */
export const RAIL_TYPES = new Set([0, 1, 2, 5, 7, 12])
/** Recency window for Replay. */
export const RECENT_DAYS = 30

export const BASEMAPS = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
}

/** Glyphs from the basemap (the brand's condensed face has no glyph PBFs). */
export const LABEL_FONT = ['Noto Sans Bold']

export const SEATTLE: [number, number] = [-122.3321, 47.6062]

/**
 * How far the map can pan and zoom out: Washington State (about 124.8°W–116.9°W, 45.5°N–49°N)
 * plus margin. The margin is generous north–south so a tall phone map can still fit the whole
 * state's width at the furthest zoom-out; there's no reason to see more than that.
 */
export const MAX_BOUNDS: [[number, number], [number, number]] = [
  [-129, 42.5],
  [-112, 52],
]
