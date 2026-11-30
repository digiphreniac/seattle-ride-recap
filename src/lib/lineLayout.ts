import type { Stop } from './transit-data'

/**
 * Where stops sit along a line diagram (Overview's Lines and Replay's Lines share this).
 *
 * With the route's stop order (its longest trip), stops are spaced evenly in running order, the way
 * line diagrams are drawn; without it, they're projected onto the route's longer axis. Either way the
 * line reads north to south, or west to east.
 *
 * `extent: 'route'` draws the whole route, ends labelled with its end stops. `extent: 'visited'`
 * (Replay) draws only the stretch between the rider's outermost stops so far, so the line stretches
 * as new stops appear; its ends say which way the route continues ("toward").
 */
export type LineLayout = {
  /** Position (px from the left of the diagram) of any stop, including ones the order skips. */
  x: (stop: Stop) => number
  /** The route's own stops within the drawn stretch: dots for rail, ticks for buses. */
  ticks: Array<{ x: number; name: string }>
  /** Labels for the two ends. */
  ends: [string, string]
  /** True when `ends` name where the route continues, not where it ends. */
  toward: boolean
}

export function layoutLine(options: {
  order: Stop[] | undefined
  routeStops: Stop[]
  visited: Stop[]
  /** Length of the drawn line, px. */
  length: number
  /** Where the line starts, px from the left. */
  margin: number
  extent: 'route' | 'visited'
}): LineLayout {
  const { order, routeStops, visited, length, margin, extent } = options
  const latSpan = (stops: Stop[]) => Math.max(...stops.map((s) => s.lat)) - Math.min(...stops.map((s) => s.lat))
  const lonSpan = (stops: Stop[]) => Math.max(...stops.map((s) => s.lon)) - Math.min(...stops.map((s) => s.lon))

  if (order && order.length >= 2) {
    // A degree of latitude is ~1.5× a degree of longitude here.
    const vertical = latSpan(order) * 1.5 >= lonSpan(order)
    const first = order[0]
    const last = order[order.length - 1]
    const flip = vertical ? first.lat < last.lat : first.lon > last.lon
    const stops = flip ? [...order].reverse() : order
    const indexOf = new Map(stops.map((stop, i) => [stop.id, i]))
    // A stop the longest trip skips (the other side of the street, a short-turn) takes its nearest stop's place.
    const indexFor = (stop: Stop) => {
      const exact = indexOf.get(stop.id)
      if (exact != null) return exact
      let best = 0
      let bestDistance = Infinity
      stops.forEach((candidate, i) => {
        const d = (candidate.lat - stop.lat) ** 2 + ((candidate.lon - stop.lon) * 0.67) ** 2
        if (d < bestDistance) [best, bestDistance] = [i, d]
      })
      return best
    }

    let lo = 0
    let hi = stops.length - 1
    if (extent === 'visited' && visited.length) {
      const indexes = visited.map(indexFor)
      lo = Math.min(...indexes)
      hi = Math.max(...indexes)
    }
    const span = hi - lo
    const at = (i: number) => (span ? margin + ((i - lo) / span) * length : margin + length / 2)
    const ticks = stops.slice(lo, hi + 1).map((stop, k) => ({ x: at(lo + k), name: stop.name }))
    if (extent === 'route') return { x: (stop) => at(indexFor(stop)), ticks, ends: [stops[0].name, stops[stops.length - 1].name], toward: false }
    // Visited stretch: the ends say where the route goes on to (blank where it really ends here).
    return {
      x: (stop) => at(indexFor(stop)),
      ticks,
      ends: [lo > 0 ? stops[0].name : '', hi < stops.length - 1 ? stops[stops.length - 1].name : ''],
      toward: true,
    }
  }

  const extentStops = extent === 'visited' && visited.length ? visited : routeStops.length ? routeStops : visited
  const vertical = latSpan(extentStops) * 1.5 >= lonSpan(extentStops)
  const value = (stop: Stop) => (vertical ? -stop.lat : stop.lon)
  const values = extentStops.map(value)
  const min = Math.min(...values)
  const span = Math.max(...values) - min
  const x = (stop: Stop) => (span ? margin + ((value(stop) - min) / span) * length : margin + length / 2)
  const inside = routeStops.filter((stop) => value(stop) >= min - 1e-9 && value(stop) <= min + span + 1e-9)
  const sorted = [...extentStops].sort((a, b) => value(a) - value(b))
  if (extent === 'visited') return { x, ticks: inside.map((stop) => ({ x: x(stop), name: stop.name })), ends: ['', ''], toward: true }
  return { x, ticks: routeStops.map((stop) => ({ x: x(stop), name: stop.name })), ends: sorted.length ? [sorted[0].name, sorted[sorted.length - 1].name] : ['', ''], toward: false }
}
