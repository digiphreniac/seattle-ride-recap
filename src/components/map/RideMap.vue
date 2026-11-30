<script setup lang="ts">
import * as maplibregl from 'maplibre-gl'
import type { GeoJSONSource, LngLatBoundsLike } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { IconMapPinOff } from '@tabler/icons-vue'
import { computed, onActivated, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useReducedMotion } from '../../composables/useReducedMotion'
import { useTheme } from '../../composables/useTheme'
import { bulletFor, bulletText } from '../../lib/bullets'
import type { Camera as CameraPosition } from '../../lib/cameraPath'
import { hasLineColor, readableTextOn } from '../../lib/colors'
import { formatDateKey, formatNumber, plural } from '../../lib/format'
import { dateKeyOf, type StopTotal } from '../../lib/stats'
import { routeStubs, type LonLat, type Stub } from '../../lib/stubs'
import { loadRouteShapes, type Stop } from '../../lib/transit-data'
import { useSession } from '../../stores/session'
import { addBulletImages, addNowImages, muteBasemap } from './basemap'
import { MapFx, type ReplayTap } from './mapFx'
import {
  BASEMAPS,
  LABEL_FONT,
  MAX_BOUNDS,
  mapTokens,
  RAIL_EXTRA_PX,
  RAIL_TYPES,
  RECENT_DAYS,
  SEATTLE,
  TIERS,
  tierFor,
  ZOOM_SHRINK,
  type RoutesMode,
} from './mapStyles'
import StopCard from './StopCard.vue'

/*
 * The rider's map, drawn to one designed encoding (docs/map-design-spec.md, gitignored):
 * neutral ink stops sized in 3 absolute tiers (rail stations are rings), route color only on
 * lines, honest route "stubs" around the stops tapped at (no whole routes unless asked), faint
 * rail lines for orientation, a muted basemap, and, in Replay, a separate tiny effects source for
 * the "now" ring and friends so the big sources never change per frame.
 */

const props = withDefaults(
  defineProps<{
    stops: StopTotal[]
    routesMode?: RoutesMode
    /** Show route-number badges on the lines (one per route on screen). A focused route always gets one. */
    routeNumbers?: boolean
    /** Replay: show the current stop's name plate beside the target. */
    stopNames?: boolean
    focusedRouteKey?: string | null
    selectedStopId?: string | null
    /** Replay: the replay time stops are judged recent against; null = no recency. */
    recencyAt?: number | null
    /**
     * browse: no stop names on the map (hover or tap for them); playing: Replay is running (only the
     * current stop is named, by the effects layer); paused / reveal (Replay paused or finished): the
     * top stop so far is named with its count.
     */
    mode?: 'browse' | 'playing' | 'paused' | 'reveal'
    /** Changing this re-fits the map to the stops. */
    fitKey?: string
    /**
     * The map is hidden (Replay's Lines view): keep the effects' state current (rain mode depends
     * on it) but don't redraw; catch up in one go when it's shown again.
     */
    paused?: boolean
  }>(),
  { routesMode: 'near', routeNumbers: false, stopNames: true, focusedRouteKey: null, selectedStopId: null, recencyAt: null, mode: 'browse', paused: false },
)
const emit = defineEmits<{
  selectStop: [stopId: string | null]
  focusRoute: [routeKey: string]
  /** The user dragged, zoomed or pinched the map themselves. */
  userMove: []
}>()

// MapLibre v6's worker is served as a plain file by the maplibre-worker plugin in vite.config.ts.
maplibregl.setWorkerUrl(`${import.meta.env.BASE_URL}${__MAPLIBRE_WORKER__}`)

const supported = (() => {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2'))
  } catch {
    return false
  }
})()

const DAY = 24 * 60 * 60 * 1000
const RECENCY_TWEEN_MS = 400
const REVEAL_TWEEN_MS = 800
const STUB_FADE_IN_MS = 300

const container = ref<HTMLDivElement | null>(null)
const map = shallowRef<maplibregl.Map | null>(null)
const shapes = shallowRef(new Map<string, LonLat[][]>())
const session = useSession()
const { isDark } = useTheme()
const reducedMotion = useReducedMotion()
const tokens = computed(() => mapTokens(isDark.value))
const narrow = ref(false)
const choices = ref<Array<{ id: string; name: string; detail: string }> | null>(null)
let hoverPopup: maplibregl.Popup | null = null

type Json = maplibregl.ExpressionSpecification
const expr = (value: unknown) => value as Json

// ---- Stops ----

const ranked = computed(() => [...props.stops].sort((a, b) => b.count - a.count || b.last - a.last))
const rankOf = computed(() => new Map(ranked.value.map((item, i) => [item.stop.id, i + 1])))
const isRail = (stop: Stop) => stop.routes.some((route) => RAIL_TYPES.has(route.type))
const radiusOf = (count: number, rail: boolean) => TIERS[tierFor(count)].radius + (rail ? RAIL_EXTRA_PX : 0)

const featureIds = new Map<string, number>()
const idFor = (key: string) => {
  let id = featureIds.get(key)
  if (id == null) featureIds.set(key, (id = featureIds.size + 1))
  return id
}

/** Gray state per stop / stub, with when it last flipped (for the 400 ms tween). */
const grayState = new Map<string, { g: 0 | 1; flipAt: number; dur: number }>()
let tweenUntil = 0
let flipDuration = RECENCY_TWEEN_MS

function trackGray(key: string, g: 0 | 1, wall: number) {
  const state = grayState.get(key)
  if (!state) {
    const fresh = { g, flipAt: 0, dur: 1 }
    grayState.set(key, fresh)
    return fresh
  }
  if (state.g !== g) {
    state.g = g
    state.flipAt = wall
    state.dur = flipDuration
    tweenUntil = Math.max(tweenUntil, wall + flipDuration)
  }
  return state
}

const recentCutoff = () => (props.recencyAt == null ? null : props.recencyAt - RECENT_DAYS * DAY)
const fx = new MapFx({ reducedMotion: () => reducedMotion.value })
let appearing = new Set<string>()
let stopSignature = ''

function stopData(wall: number) {
  const cutoff = recentCutoff()
  const focus = props.focusedRouteKey
  const nowId = fx.nowStopId()
  const features = props.stops.map((item) => {
    const rail = isRail(item.stop)
    const tier = tierFor(item.count)
    const past = cutoff != null && item.last < cutoff
    const dim = focus != null && !item.routes.some((route) => route.key === focus)
    const state = trackGray(`s:${item.stop.id}`, past || dim ? 1 : 0, wall)
    const rank = rankOf.value.get(item.stop.id) ?? 999
    return {
      type: 'Feature' as const,
      id: idFor(`s:${item.stop.id}`),
      geometry: { type: 'Point' as const, coordinates: [item.stop.lon, item.stop.lat] },
      properties: {
        sid: item.stop.id,
        name: item.stop.name,
        label: `${item.stop.name} · ${formatNumber(item.count)}`,
        rank,
        r: radiusOf(item.count, rail),
        rail,
        g: state.g,
        flipAt: state.flipAt,
        dur: state.dur,
        hidden: appearing.has(item.stop.id),
        // The stop under the "now" target keeps its own label out of the target's way.
        now: item.stop.id === nowId,
        sort: tier * 10 + (state.g ? 0 : 5) + (item.last / 1e13),
      },
    }
  })
  return { type: 'FeatureCollection' as const, features }
}

/** Data changed while paused; redraw it when unpaused. */
let stale = false

function pushStops() {
  if (props.paused) {
    stale = true
    return
  }
  const source = map.value?.getSource('stops') as GeoJSONSource | undefined
  const wall = performance.now()
  const data = stopData(wall)
  const signature = data.features.map((f) => `${f.id}:${f.properties.r}:${f.properties.g}:${f.properties.hidden ? 1 : 0}:${f.properties.now ? 1 : 0}:${f.properties.rank}:${f.properties.label}`).join('|')
  if (signature === stopSignature && source) return
  stopSignature = signature
  source?.setData(data)
  kick()
}

// ---- Routes: stubs, whole routes, rail context ----

/** (route, stop) pairs from the stops shown, grouped by route. */
const pairs = computed(() => {
  const byRoute = new Map<string, { key: string; label: string; color: string; colored: boolean; rail: boolean; stops: Array<{ stopId: string; lon: number; lat: number }> }>()
  for (const item of props.stops) {
    for (const total of item.routes) {
      const route = total.route
      if (!route) continue
      let entry = byRoute.get(route.id)
      if (!entry) {
        entry = { key: total.key, label: total.label, color: total.color, colored: hasLineColor(route, total.label), rail: RAIL_TYPES.has(route.type), stops: [] }
        byRoute.set(route.id, entry)
      }
      entry.stops.push({ stopId: item.stop.id, lon: item.stop.lon, lat: item.stop.lat })
    }
  }
  return byRoute
})

const railRouteIds = computed(() => (session.transit?.routes ?? []).filter((route) => RAIL_TYPES.has(route.type)).map((route) => route.id))

// Fetch shapes for ridden routes and rail lines.
watch(
  () => [...pairs.value.keys(), ...railRouteIds.value].join(','),
  async () => {
    const wanted = [...new Set([...pairs.value.keys(), ...railRouteIds.value])].filter((id) => !shapes.value.has(id))
    if (!wanted.length) return
    const loaded = await Promise.all(wanted.map(async (id) => [id, (await loadRouteShapes(id)) as LonLat[][]] as const))
    const next = new Map(shapes.value)
    for (const [id, lines] of loaded) next.set(id, lines)
    shapes.value = next
  },
  { immediate: true },
)

/** A route's published stops, so its fade can be measured in stops. */
function routeStopsFor(routeId: string): LonLat[] | undefined {
  return session.transit?.stopsByRoute.get(routeId)?.map((stop) => [stop.lon, stop.lat] as LonLat)
}

/** Stubs per route, cached by the route's set of stops (only a route that gains a stop recomputes). */
const stubCache = new Map<string, { key: string; stubs: Stub[] }>()
function stubsFor(routeId: string, stops: Array<{ stopId: string; lon: number; lat: number }>) {
  const lines = shapes.value.get(routeId)
  if (!lines) return []
  const key = stops.map((s) => s.stopId).sort().join(',')
  const cached = stubCache.get(routeId)
  if (cached?.key === key) return cached.stubs
  const stubs = routeStubs(routeId, lines, stops, routeStopsFor(routeId))
  stubCache.set(routeId, { key, stubs })
  return stubs
}

const stopBorn = new Map<string, number>()

function stubData(wall: number) {
  const t = tokens.value
  const focus = props.focusedRouteKey
  const cutoff = recentCutoff()
  const lastOf = new Map(props.stops.map((item) => [item.stop.id, item.last]))
  const features: unknown[] = []
  for (const [routeId, entry] of pairs.value) {
    const color = entry.colored ? entry.color : t.busLine
    for (const stub of stubsFor(routeId, entry.stops)) {
      const key = `r:${routeId}:${stub.stopIds[0]}`
      const last = Math.max(...stub.stopIds.map((id) => lastOf.get(id) ?? 0))
      const past = cutoff != null && last < cutoff
      const dim = focus != null && entry.key !== focus
      const state = trackGray(key, past || dim ? 1 : 0, wall)
      for (const id of stub.stopIds) if (!stopBorn.has(`${routeId}|${id}`)) stopBorn.set(`${routeId}|${id}`, props.recencyAt != null ? wall : 0)
      const bornAt = Math.min(...stub.stopIds.map((id) => stopBorn.get(`${routeId}|${id}`) ?? 0))
      if (bornAt > 0) tweenUntil = Math.max(tweenUntil, bornAt + STUB_FADE_IN_MS)
      stub.pieces.forEach((piece) => {
        features.push({
          type: 'Feature',
          id: idFor(key),
          geometry: { type: 'LineString', coordinates: piece.coordinates },
          properties: {
            routeKey: entry.key,
            color,
            colored: entry.colored,
            rail: entry.rail,
            text: bulletText(entry.label),
            textColor: readableTextOn(color),
            opacity: piece.opacity,
            core: piece.core,
            g: state.g,
            flipAt: state.flipAt,
            dur: state.dur,
            bornAt,
          },
        })
      })
    }
  }
  return { type: 'FeatureCollection' as const, features }
}

function wholeRouteData() {
  const t = tokens.value
  const ids = props.routesMode === 'whole' ? [...pairs.value.keys()] : []
  const focused = props.focusedRouteKey ? [...pairs.value].find(([, entry]) => entry.key === props.focusedRouteKey)?.[0] : null
  if (focused && !ids.includes(focused)) ids.push(focused)
  return {
    type: 'FeatureCollection' as const,
    features: ids.flatMap((id) => {
      const entry = pairs.value.get(id)
      const lines = shapes.value.get(id)
      if (!entry || !lines?.length) return []
      const color = entry.colored ? entry.color : t.busLine
      return [{ type: 'Feature' as const, geometry: { type: 'MultiLineString' as const, coordinates: lines }, properties: { routeKey: entry.key, color, rail: entry.rail, text: bulletText(entry.label), textColor: readableTextOn(color) } }]
    }),
  }
}

function railData() {
  const routes = session.transit?.routesById
  return {
    type: 'FeatureCollection' as const,
    features: railRouteIds.value.flatMap((id) => {
      const lines = shapes.value.get(id)
      const route = routes?.get(id)
      if (!lines?.length || !route) return []
      const color = route.color && /^#?[0-9A-F]{6}$/i.test(route.color) ? (route.color.startsWith('#') ? route.color : `#${route.color}`) : tokens.value.busLine
      return [{ type: 'Feature' as const, geometry: { type: 'MultiLineString' as const, coordinates: lines }, properties: { color } }]
    }),
  }
}

function pushRoutes() {
  if (props.paused) {
    stale = true
    return
  }
  const instance = map.value
  if (!instance?.getSource('stubs')) return
  ;(instance.getSource('stubs') as GeoJSONSource).setData(stubData(performance.now()) as never)
  ;(instance.getSource('whole') as GeoJSONSource).setData(wholeRouteData())
  ;(instance.getSource('rail') as GeoJSONSource).setData(railData())
  kick()
  placeBadgesWhenDrawn()
}

// ---- Paint expressions (tweens use a per-frame "now" literal: paint transitions can't animate data-driven values) ----

const zoomed = (base: unknown, extra: unknown = 0) => expr(['interpolate', ['linear'], ['zoom'], 8, ['+', ['*', base, ZOOM_SHRINK], extra], 13.5, ['+', base, extra]])
const zoomWidth = (width: number) => expr(['interpolate', ['linear'], ['zoom'], 8, width * ZOOM_SHRINK, 13.5, width])
const progress = (now: number) => ['min', 1, ['max', 0, ['/', ['-', now, ['get', 'flipAt']], ['max', 1, ['get', 'dur']]]]]
/** Full → gray (or back) as the flip progresses. */
const mix = (now: number, full: unknown, gray: unknown) =>
  expr(['case', ['==', ['get', 'g'], 1], ['interpolate', ['linear'], progress(now), 0, full, 1, gray], ['interpolate', ['linear'], progress(now), 0, gray, 1, full]])
const born = (now: number) => ['min', 1, ['max', 0, ['/', ['-', now, ['get', 'bornAt']], STUB_FADE_IN_MS]]]

function stopColors(now: number) {
  const t = tokens.value
  const ink = mix(now, t.ink, t.past)
  return { fill: expr(['case', ['get', 'rail'], t.page, ink]), stroke: expr(['case', ['get', 'rail'], ink, t.page]) }
}

function stubPaint(now: number) {
  const t = tokens.value
  return {
    color: expr(['case', ['get', 'colored'], ['to-color', ['get', 'color']], mix(now, t.busLine, t.past)]),
    opacity: expr(['*', ['get', 'opacity'], born(now), ['case', ['get', 'colored'], mix(now, 1, 0.6), 1]]),
    casing: expr(['*', ['get', 'opacity'], born(now)]),
  }
}

function applyTweens(now: number) {
  const instance = map.value
  if (!instance?.getLayer('stops')) return
  const colors = stopColors(now)
  instance.setPaintProperty('stops', 'circle-color', colors.fill)
  instance.setPaintProperty('stops', 'circle-stroke-color', colors.stroke)
  const stub = stubPaint(now)
  instance.setPaintProperty('stubs', 'line-color', stub.color)
  instance.setPaintProperty('stubs', 'line-opacity', stub.opacity)
  instance.setPaintProperty('stubs-casing', 'line-opacity', stub.casing)
}

// ---- Layers ----

/** The current stop's name plate: just see-through enough to show what's under it, text still ~13:1. */
const PLATE_OPACITY = 0.88

/** A paused or finished replay names only its top stop on the map, with its count. */
const REVEAL_LABELS = 1

function addLayers(instance: maplibregl.Map) {
  const t = tokens.value
  const now = performance.now()
  muteBasemap(instance, t.dark)
  addBulletImages(instance)
  addNowImages(instance, t.ink, t.page)
  // Our lines go above every road and area but below the street labels that follow them. (Not simply
  // "below the first label": the dark style draws a water label before its roads, which would bury our lines.)
  const styleLayers = instance.getStyle().layers ?? []
  const lastShape = styleLayers.map((layer) => layer.type !== 'symbol').lastIndexOf(true)
  const beforeLabels = styleLayers.slice(lastShape + 1).find((layer) => layer.type === 'symbol')?.id

  instance.addSource('rail', { type: 'geojson', data: railData() })
  instance.addSource('whole', { type: 'geojson', data: wholeRouteData() })
  instance.addSource('stubs', { type: 'geojson', data: stubData(now) as never })
  instance.addSource('stops', { type: 'geojson', data: stopData(now) })
  instance.addSource('fx', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  stopSignature = ''

  const round = { 'line-cap': 'round', 'line-join': 'round' } as const
  const add = (layer: unknown, before?: string) => instance.addLayer(layer as maplibregl.AddLayerObject, before)

  // Lines sit under the basemap's labels so street names stay readable.
  add({ id: 'rail-casing', type: 'line', source: 'rail', layout: round, paint: { 'line-color': t.page, 'line-width': zoomWidth(5), 'line-opacity': 0.4 } }, beforeLabels)
  add({ id: 'rail', type: 'line', source: 'rail', layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': zoomWidth(2), 'line-opacity': 0.4 } }, beforeLabels)
  add({ id: 'whole-casing', type: 'line', source: 'whole', layout: round, paint: { 'line-color': t.page, 'line-width': zoomWidth(5), 'line-opacity': 0.85 } }, beforeLabels)
  add({ id: 'whole', type: 'line', source: 'whole', layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': zoomWidth(2), 'line-opacity': 0.85 } }, beforeLabels)
  const stub = stubPaint(now)
  add({ id: 'stubs-casing', type: 'line', source: 'stubs', layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': t.page, 'line-width': zoomWidth(6), 'line-opacity': stub.casing } }, beforeLabels)
  add({ id: 'stubs', type: 'line', source: 'stubs', layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': stub.color, 'line-width': zoomWidth(3), 'line-opacity': stub.opacity } }, beforeLabels)
  add({ id: 'fx-stub', type: 'line', source: 'fx', filter: ['==', ['get', 'kind'], 'stub'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': ['get', 'color'], 'line-width': zoomWidth(3.5), 'line-opacity': ['get', 'opacity'] } }, beforeLabels)

  // Everything of ours that's a point sits on top.
  add({ id: 'fx-connector', type: 'line', source: 'fx', filter: ['==', ['get', 'kind'], 'connector'], paint: { 'line-color': t.ink, 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': ['get', 'opacity'] } })
  const colors = stopColors(now)
  add({
    id: 'stops',
    type: 'circle',
    source: 'stops',
    filter: ['!', ['get', 'hidden']],
    layout: { 'circle-sort-key': ['get', 'sort'] },
    paint: { 'circle-radius': zoomed(['get', 'r']), 'circle-color': colors.fill, 'circle-stroke-color': colors.stroke, 'circle-stroke-width': ['case', ['get', 'rail'], 2, 1.5] },
  })
  add({ id: 'stops-hit', type: 'circle', source: 'stops', paint: { 'circle-radius': 14, 'circle-opacity': 0 } })
  add({
    id: 'selected',
    type: 'circle',
    source: 'stops',
    filter: ['==', ['get', 'sid'], props.selectedStopId ?? ''],
    paint: { 'circle-radius': zoomed(['get', 'r'], 4), 'circle-opacity': 0, 'circle-stroke-color': t.ink, 'circle-stroke-width': 2 },
  })
  add({
    id: 'fx-appear',
    type: 'circle',
    source: 'fx',
    filter: ['==', ['get', 'kind'], 'appear'],
    paint: { 'circle-radius': zoomed(['get', 'r']), 'circle-color': ['case', ['get', 'rail'], t.page, t.ink], 'circle-stroke-color': ['case', ['get', 'rail'], t.ink, t.page], 'circle-stroke-width': ['case', ['get', 'rail'], 2, 1.5] },
  })
  // "Now" is a fixed-size ink reticle (ring + four ticks): no hue, so it never competes with route
  // colors; a shape no data uses, so it can't read as a stop, station or selection; and the same
  // size at every stop, so it never reads as ride count. A page-colored outline cuts it out of the
  // lines beneath. First visits send out one thin ring from it.
  const zoomScale = (value: unknown) => expr(['interpolate', ['linear'], ['zoom'], 8, ['*', value, 0.8], 13.5, value])
  add({ id: 'fx-ring', type: 'circle', source: 'fx', filter: ['==', ['get', 'kind'], 'ring'], paint: { 'circle-radius': zoomScale(['get', 'px']), 'circle-opacity': 0, 'circle-stroke-color': t.ink, 'circle-stroke-width': 1.5, 'circle-stroke-opacity': ['get', 'opacity'] } })
  add({
    id: 'fx-now',
    type: 'symbol',
    source: 'fx',
    filter: ['==', ['get', 'kind'], 'now'],
    layout: { 'icon-image': 'now-reticle', 'icon-size': zoomScale(['get', 'scale']), 'icon-allow-overlap': true, 'icon-ignore-placement': true },
    paint: { 'icon-opacity': ['get', 'opacity'] },
  })

  const label = (size: number) => ({
    'text-field': ['get', 'label'],
    'text-font': LABEL_FONT,
    'text-size': size,
    'text-variable-anchor': ['right', 'left', 'top', 'bottom'],
    'text-radial-offset': 1.15,
    'text-justify': 'auto',
    'symbol-sort-key': ['get', 'rank'],
  })
  const labelPaint = { 'text-color': t.ink, 'text-halo-color': t.page, 'text-halo-width': 2 }
  add({ id: 'labels', type: 'symbol', source: 'stops', filter: ['all', ['<=', ['get', 'rank'], REVEAL_LABELS], ['!', ['get', 'hidden']], ['!', ['get', 'now']]], layout: label(narrow.value ? 11 : 12), paint: labelPaint })

  // Route-number badges: one per route on screen (see placeBadges), so a route with several shape
  // variants or spans never repeats its number.
  instance.addSource('badges', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  for (const [rail, image] of [[true, 'bullet-rail'], [false, 'bullet-bus']] as const) {
    add({
      id: `badges-${rail ? 'rail' : 'bus'}`,
      type: 'symbol',
      source: 'badges',
      filter: ['==', ['get', 'rail'], rail],
      layout: { 'icon-image': image, 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 4, 2, 4], 'text-field': ['get', 'text'], 'text-font': LABEL_FONT, 'text-size': 11 },
      paint: { 'icon-color': ['get', 'color'], 'text-color': ['get', 'textColor'] },
    })
  }
  add({
    id: 'fx-label',
    type: 'symbol',
    source: 'fx',
    filter: ['==', ['get', 'kind'], 'label'],
    // The current stop's name on a dark plate: the "you are here" convention from station signage,
    // the heaviest mark on the map, so it's found at a glance without any color.
    layout: {
      ...label(12),
      'text-field': ['get', 'name'],
      'text-radial-offset': 2.1,
      'text-allow-overlap': true,
      'text-ignore-placement': true,
      'icon-image': 'now-plate',
      'icon-text-fit': 'both',
      'icon-text-fit-padding': [2, 5, 2, 5],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    // The plate is slightly see-through (88%) so a line passing under it still shows; the text stays solid.
    paint: { 'text-color': t.page, 'text-opacity': ['get', 'opacity'], 'icon-opacity': ['*', PLATE_OPACITY, ['get', 'opacity']] },
  })
  applyVisibility()
  kick()
  placeBadgesWhenDrawn()
}

function applyVisibility() {
  const instance = map.value
  if (!instance?.getLayer('stops')) return
  const show = (id: string, on: boolean) => instance.getLayer(id) && instance.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
  const routes = props.routesMode !== 'off'
  for (const id of ['rail-casing', 'rail', 'stubs-casing', 'stubs']) show(id, routes)
  show('labels', props.mode === 'paused' || props.mode === 'reveal')
  show('fx-label', props.stopNames)
}

// ---- Route-number badges: one per route, on the part of its line nearest the middle of the view ----

function placeBadges() {
  const instance = map.value
  const source = instance?.getSource('badges') as GeoJSONSource | undefined
  if (!instance || !source) return
  const wanted = new Set<string>()
  // Hidden while playing: they'd re-place on every camera move.
  if (props.routesMode !== 'off' && props.mode !== 'playing') {
    if (props.routeNumbers) for (const entry of pairs.value.values()) wanted.add(entry.key)
    if (props.focusedRouteKey) wanted.add(props.focusedRouteKey)
  }
  const best = new Map<string, { distance: number; at: [number, number]; properties: Record<string, unknown> }>()
  if (wanted.size) {
    const canvas = instance.getCanvas()
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    const inset = 28
    const features = instance.queryRenderedFeatures({ layers: ['stubs', 'whole'].filter((id) => instance.getLayer(id)) })
    for (const feature of features) {
      const key = feature.properties.routeKey as string
      // Stubs: only their solid middle, not the fading ends.
      // Stubs: only the solid span and the strong start of the fade.
      if (!wanted.has(key) || (feature.layer.id === 'stubs' && feature.properties.opacity < 0.6)) continue
      const geometry = feature.geometry as unknown as { type: string; coordinates: unknown }
      const lines = (geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates) as Array<Array<[number, number]>>
      for (const line of lines) {
        for (const point of line) {
          const p = instance.project(point)
          if (p.x < inset || p.y < inset || p.x > width - inset || p.y > height - inset) continue
          const distance = Math.hypot(p.x - width / 2, p.y - height / 2)
          const current = best.get(key)
          if (!current || distance < current.distance) best.set(key, { distance, at: point, properties: feature.properties })
        }
      }
    }
  }
  source.setData({
    type: 'FeatureCollection',
    features: [...best.values()].map(({ at, properties }) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: at },
      properties: { rail: properties.rail, text: properties.text, color: properties.color, textColor: properties.textColor },
    })),
  })
}

/** Re-place badges once the map has drawn its latest data. */
function placeBadgesWhenDrawn() {
  const instance = map.value
  if (!instance) return
  instance.once('idle', placeBadges)
  instance.triggerRepaint()
}

// ---- Animation (effects and tweens), run only while something is changing ----

let frame = 0
function kick() {
  if (!frame && map.value && !props.paused) frame = requestAnimationFrame(animate)
}

function animate() {
  frame = 0
  const instance = map.value
  if (!instance?.getSource('fx')) return
  const wall = performance.now()
  ;(instance.getSource('fx') as GeoJSONSource).setData({ type: 'FeatureCollection', features: fx.features(wall) as never })
  const nextAppearing = fx.appearingIds(wall)
  if (nextAppearing.size !== appearing.size || [...nextAppearing].some((id) => !appearing.has(id))) {
    appearing = nextAppearing
    pushStops()
  }
  applyTweens(wall)
  if (fx.active(wall) || wall < tweenUntil) kick()
}

// ---- Interaction: 44 px taps, "Which stop?", stub taps focus a route, hover names ----

function onClick(event: maplibregl.MapMouseEvent) {
  const instance = map.value
  if (!instance) return
  const { x, y } = event.point
  const hits = instance.queryRenderedFeatures([[x - 22, y - 22], [x + 22, y + 22]], { layers: ['stops'] })
  if (hits.length) {
    const unique = [...new Map(hits.map((hit) => [hit.properties.sid as string, hit])).values()]
    const withDistance = unique
      .map((hit) => {
        const p = instance.project((hit.geometry as unknown as { coordinates: [number, number] }).coordinates)
        return { id: hit.properties.sid as string, distance: Math.hypot(p.x - x, p.y - y) }
      })
      .sort((a, b) => a.distance - b.distance)
    const close = withDistance.filter((hit) => hit.distance <= withDistance[0].distance + 12)
    if (close.length > 1) {
      choices.value = close.slice(0, 6).map((hit) => {
        const item = props.stops.find((s) => s.stop.id === hit.id)!
        return { id: hit.id, name: item.stop.name, detail: plural(item.count, 'ride') }
      })
      return
    }
    choices.value = null
    emit('selectStop', withDistance[0].id)
    return
  }
  choices.value = null
  const stub = instance.queryRenderedFeatures([[x - 10, y - 10], [x + 10, y + 10]], { layers: ['stubs'] })[0]
  if (stub) {
    emit('focusRoute', stub.properties.routeKey as string)
    return
  }
  emit('selectStop', null)
}

function onHover(event: maplibregl.MapLayerMouseEvent) {
  const instance = map.value
  if (!instance || !event.features?.length) return
  // Hover areas overlap downtown: name the stop nearest the pointer, not whichever was found first.
  const at = (f: maplibregl.MapGeoJSONFeature) => (f.geometry as unknown as { coordinates: [number, number] }).coordinates
  const distance = (f: maplibregl.MapGeoJSONFeature) => {
    const p = instance.project(at(f))
    return Math.hypot(p.x - event.point.x, p.y - event.point.y)
  }
  const feature = event.features.reduce((best, f) => (distance(f) < distance(best) ? f : best))
  instance.getCanvas().style.cursor = 'pointer'
  hoverPopup ??= new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'map-tip' })
  hoverPopup.setLngLat(at(feature)).setText(feature.properties.name as string).addTo(instance)
}

function onHoverEnd() {
  const instance = map.value
  if (instance) instance.getCanvas().style.cursor = ''
  hoverPopup?.remove()
}

const selectedCard = computed(() => {
  const item = props.stops.find((entry) => entry.stop.id === props.selectedStopId)
  if (!item) return null
  const first = formatDateKey(dateKeyOf(new Date(item.first)))
  const last = formatDateKey(dateKeyOf(new Date(item.last)))
  const rank = rankOf.value.get(item.stop.id)
  return {
    name: item.stop.name,
    detail: `${plural(item.count, 'ride')}${rank ? ` · your #${rank} stop` : ''}`,
    dates: first === last ? first : `${first} – ${last}`,
    routes: item.routes.slice(0, 8).map((route) => ({ key: route.key, label: route.label, bullet: bulletFor(route.route, route.label, route.color) })),
  }
})

// ---- Camera hooks for replay's "Follow rides" ----
//
// Replay owns the choreography (what to frame, when, how fast); the map only answers "what camera
// shows these stops?" and places the camera where it's told, every frame.

/** Room around a followed shot's area (which already includes context): extra at the top clears the buttons and the Auto chip. */
const FOLLOW_PADDING = { top: 48, right: 24, bottom: 24, left: 24 }
const FOLLOW_MIN_ZOOM = 8
/** Close enough to frame a neighborhood (about 5 km across on a laptop screen). */
const FOLLOW_MAX_ZOOM = 13.5

/** The camera that frames these points, or null before the map is ready. */
function cameraFor(points: Array<[number, number]>, options: { minZoom?: number; maxZoom?: number } = {}): CameraPosition | null {
  const instance = map.value
  if (!instance || !points.length) return null
  const bounds = new maplibregl.LngLatBounds()
  for (const point of points) bounds.extend(point)
  const maxZoom = options.maxZoom ?? FOLLOW_MAX_ZOOM
  const camera = instance.cameraForBounds(bounds as LngLatBoundsLike, { padding: FOLLOW_PADDING, maxZoom })
  if (!camera?.center) return null
  const center = maplibregl.LngLat.convert(camera.center)
  const zoom = Math.min(maxZoom, Math.max(options.minZoom ?? FOLLOW_MIN_ZOOM, camera.zoom ?? instance.getZoom()))
  return { lng: center.lng, lat: center.lat, zoom }
}

function getCamera(): CameraPosition | null {
  const instance = map.value
  if (!instance) return null
  const center = instance.getCenter()
  return { lng: center.lng, lat: center.lat, zoom: instance.getZoom() }
}

function setCamera(camera: CameraPosition) {
  map.value?.jumpTo({ center: [camera.lng, camera.lat], zoom: camera.zoom })
}

/** Distance between two cameras' centers, in screen widths at the first camera's zoom. */
function widthsBetween(a: CameraPosition, b: CameraPosition) {
  const instance = map.value
  if (!instance) return 0
  const worldPixels = 512 * 2 ** a.zoom
  const pa = maplibregl.MercatorCoordinate.fromLngLat([a.lng, a.lat])
  const pb = maplibregl.MercatorCoordinate.fromLngLat([b.lng, b.lat])
  return (Math.hypot(pb.x - pa.x, pb.y - pa.y) * worldPixels) / Math.max(1, instance.getCanvas().clientWidth)
}

/** Every stop on the map, for replay's closing "everywhere you went" shot. */
function cameraForAll() {
  return cameraFor(
    props.stops.map((item) => [item.stop.lon, item.stop.lat] as [number, number]),
    { minZoom: 7, maxZoom: 13 },
  )
}

// ---- Replay effects API ----

/** A ride lands: play its effects. Returns true when fast taps have switched to rain mode. */
function tap(input: ReplayTap) {
  const rail = isRail(input.stop)
  const at: LonLat = [input.stop.lon, input.stop.lat]
  const lines = input.routeId ? shapes.value.get(input.routeId) : null
  const stub =
    props.routesMode !== 'off' && input.routeId && lines
      ? routeStubs(input.routeId, lines, [{ stopId: input.stop.id, lon: at[0], lat: at[1] }], routeStopsFor(input.routeId))[0]
      : null
  const rain = fx.tap(
    {
      stopId: input.stop.id,
      at,
      radius: radiusOf(input.count, rail),
      rail,
      name: input.stop.name,
      firstVisit: input.count === 1,
      previous: input.previous ? { stopId: input.previous.id, at: [input.previous.lon, input.previous.lat] } : null,
      transfer: input.transfer,
      untilNext: input.untilNext,
      label: input.label,
      stub: stub ? { pieces: stub.pieces, color: input.routeColored ? input.routeColor : tokens.value.busLine } : null,
    },
    performance.now(),
  )
  kick()
  return rain
}

function finishEffects() {
  fx.finish(performance.now())
  kick()
}

function clearEffects() {
  fx.clear()
  appearing = new Set()
  pushStops()
  kick()
}

defineExpose({ cameraFor, cameraForAll, getCamera, setCamera, widthsBetween, tap, finishEffects, clearEffects })

// ---- Setup ----

function fit(animate = true) {
  const instance = map.value
  if (!instance || !props.stops.length) return
  const bounds = new maplibregl.LngLatBounds()
  for (const item of props.stops) bounds.extend([item.stop.lon, item.stop.lat])
  instance.fitBounds(bounds as LngLatBoundsLike, { padding: 48, maxZoom: 14, duration: animate && !reducedMotion.value ? 600 : 0 })
}

function measure() {
  narrow.value = (container.value?.clientWidth ?? 1000) < 480
}

onMounted(() => {
  if (!supported || !container.value) return
  measure()
  const instance = new maplibregl.Map({
    container: container.value,
    style: isDark.value ? BASEMAPS.dark : BASEMAPS.light,
    center: SEATTLE,
    zoom: 10,
    maxBounds: MAX_BOUNDS,
    renderWorldCopies: false,
    // Labels appear at once: the effects source changes every frame, and a fade would restart each time.
    fadeDuration: 0,
    attributionControl: { compact: true },
    dragRotate: false,
    pitchWithRotate: false,
    cooperativeGestures: matchMedia('(pointer: coarse)').matches,
  })
  instance.touchZoomRotate.disableRotation()
  instance.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
  map.value = instance
  instance.on('style.load', () => addLayers(instance))
  instance.once('load', () => fit(false))
  instance.on('click', onClick)
  instance.on('moveend', placeBadges)
  instance.on('resize', measure)
  if (matchMedia('(hover: hover)').matches) {
    instance.on('mousemove', 'stops-hit', onHover)
    instance.on('mouseleave', 'stops-hit', onHoverEnd)
  }
  // Moves started by a person carry the original browser event; our own camera moves don't.
  for (const type of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart'] as const) {
    instance.on(type, (event: { originalEvent?: unknown }) => event.originalEvent && emit('userMove'))
  }
})

onActivated(() => map.value?.resize())

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  hoverPopup?.remove()
  map.value?.remove()
})

watch(
  () => [props.stops, props.focusedRouteKey, Math.floor((props.recencyAt ?? -DAY) / DAY)],
  (_value, old) => {
    // Clearing recency (the end of a replay) eases everything back over a longer reveal.
    const hadRecency = old != null && old[3] !== -1
    flipDuration = hadRecency && props.recencyAt == null ? REVEAL_TWEEN_MS : RECENCY_TWEEN_MS
    pushStops()
  },
)
watch(
  () => [pairs.value, shapes.value, props.focusedRouteKey, props.routesMode, Math.floor((props.recencyAt ?? -DAY) / DAY), tokens.value],
  () => pushRoutes(),
)
watch(() => [props.routesMode, props.mode, props.stopNames], applyVisibility)
watch(() => [props.routeNumbers, props.mode, props.focusedRouteKey, props.routesMode], placeBadgesWhenDrawn)
watch(isDark, (dark) => map.value?.setStyle(dark ? BASEMAPS.dark : BASEMAPS.light))
watch(() => props.fitKey, () => fit())
watch(
  () => props.paused,
  (paused) => {
    if (paused) {
      cancelAnimationFrame(frame)
      frame = 0
      return
    }
    // Shown again: size to the container, then draw everything that changed meanwhile.
    map.value?.resize()
    if (stale) {
      stale = false
      stopSignature = ''
      pushStops()
      pushRoutes()
    }
    kick()
  },
)
watch(
  () => props.selectedStopId,
  (id) => map.value?.getLayer('selected') && map.value.setFilter('selected', ['==', ['get', 'sid'], id ?? '']),
)
</script>

<template>
  <!-- Callers set the height. MapLibre's CSS makes its container position: relative, so it fills by size, not inset. -->
  <div class="relative min-h-72 overflow-hidden bg-soft">
    <div v-if="supported" ref="container" class="h-full w-full" />
    <div v-else class="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
      <IconMapPinOff class="size-6 text-faint" />
      <p class="text-sm font-bold">The map can't be shown in this browser</p>
      <p class="max-w-xs text-sm text-muted">Your browser has 3D graphics (WebGL) turned off or doesn't support it. Everything else still works.</p>
    </div>
    <slot />
    <StopCard
      :stop="selectedCard"
      :choices="selectedCard ? null : choices"
      @close="choices = null; emit('selectStop', null)"
      @choose="(id) => { choices = null; emit('selectStop', id) }"
      @focus-route="(key) => emit('focusRoute', key)"
    />
  </div>
</template>
