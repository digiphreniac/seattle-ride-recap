import { matchText, tokenize } from './orca/location'

/** Shape of public/data/transit.json, built weekly from agency GTFS feeds by scripts/build-transit-data.mjs. */
export type TransitDataFile = {
  version: 1
  generatedAt: string
  agencies: Array<{ id: string; name: string }>
  /** `order`: the route's stops in running order (its longest trip), as indexes into `stops`. */
  routes: Array<{ id: string; agency: string; short: string; long: string; color: string | null; type: number; order?: number[] }>
  stops: Array<[id: string, name: string, lat: number, lon: number, routeIndexes: number[]]>
}

export type OrcaLocationsFile = { version: 1; entries: Record<string, string> }

export type Route = TransitDataFile['routes'][number] & {
  label: string
  searchShort: string
  searchLong: string
}

export type Stop = {
  id: string
  name: string
  lat: number
  lon: number
  agency: string
  routes: Route[]
  search: string
  tokens: Set<string>
}

export type TransitIndex = {
  generatedAt: string
  agencies: Map<string, string>
  routes: Route[]
  routesById: Map<string, Route>
  stops: Stop[]
  stopsById: Map<string, Stop>
  stopsByRoute: Map<string, Stop[]>
  /** Each route's stops in running order, when the data has it. */
  routeOrder: Map<string, Stop[]>
  stopsByAgency: Map<string, Stop[]>
  verifiedLocations: Record<string, string>
}

export function buildTransitIndex(file: TransitDataFile, locations: OrcaLocationsFile | null): TransitIndex {
  const routes: Route[] = file.routes.map((route) => ({
    ...route,
    label: route.short || route.long || route.id,
    searchShort: matchText(route.short),
    searchLong: matchText(route.long),
  }))
  const stops: Stop[] = file.stops.map(([id, name, lat, lon, routeIndexes]) => {
    const search = matchText(name)
    return {
      id,
      name,
      lat,
      lon,
      agency: id.split(':')[0],
      routes: routeIndexes.map((index) => routes[index]).filter(Boolean),
      search,
      tokens: new Set(tokenize(search)),
    }
  })

  const routeOrder = new Map<string, Stop[]>()
  file.routes.forEach((route) => {
    const order = (route.order ?? []).map((i) => stops[i]).filter(Boolean)
    if (order.length >= 2) routeOrder.set(route.id, order)
  })

  const stopsByRoute = new Map<string, Stop[]>()
  const stopsByAgency = new Map<string, Stop[]>()
  for (const stop of stops) {
    for (const route of stop.routes) push(stopsByRoute, route.id, stop)
    push(stopsByAgency, stop.agency, stop)
  }

  return {
    generatedAt: file.generatedAt,
    agencies: new Map(file.agencies.map((agency) => [agency.id, agency.name])),
    routes,
    routesById: new Map(routes.map((route) => [route.id, route])),
    stops,
    stopsById: new Map(stops.map((stop) => [stop.id, stop])),
    stopsByRoute,
    routeOrder,
    stopsByAgency,
    verifiedLocations: locations?.entries ?? {},
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

const dataUrl = (path: string) => `${import.meta.env.BASE_URL}data/${path}`

let indexPromise: Promise<TransitIndex> | null = null

export function loadTransitIndex() {
  indexPromise ??= (async () => {
    const [transit, locations] = await Promise.all([
      fetchJson<TransitDataFile>('transit.json'),
      fetchJson<OrcaLocationsFile>('orca-locations.json').catch(() => null),
    ])
    return buildTransitIndex(transit, locations)
  })()
  indexPromise.catch(() => {
    indexPromise = null
  })
  return indexPromise
}

const shapeCache = new Map<string, Promise<Array<[number, number][]>>>()

/** Route shapes as arrays of [lon, lat]. Missing shape files resolve to an empty list. */
export function loadRouteShapes(routeId: string) {
  let pending = shapeCache.get(routeId)
  if (!pending) {
    const safeId = routeId.replace(/[^a-zA-Z0-9_-]/g, '_')
    pending = fetchJson<{ id: string; lines: string[] }>(`shapes/${safeId}.json`)
      .then((file) => file.lines.map(decodePolyline))
      .catch(() => [])
    shapeCache.set(routeId, pending)
  }
  return pending
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(dataUrl(path))
  if (!response.ok) throw new Error(`Couldn't load ${path} (${response.status})`)
  return response.json() as Promise<T>
}

/** Google encoded polyline (precision 5) → [lon, lat] pairs. */
export function decodePolyline(encoded: string): [number, number][] {
  const points: [number, number][] = []
  let index = 0
  let lat = 0
  let lon = 0
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0
      let shift = 0
      let byte: number
      do {
        byte = encoded.charCodeAt(index++) - 63
        result |= (byte & 0x1f) << shift
        shift += 5
      } while (byte >= 0x20)
      const delta = result & 1 ? ~(result >> 1) : result >> 1
      if (axis === 0) lat += delta
      else lon += delta
    }
    points.push([lon / 1e5, lat / 1e5])
  }
  return points
}
