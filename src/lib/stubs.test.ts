import { describe, expect, it } from 'vitest'
import { FADE_FALLBACK_M, FADE_STEP_COUNT, FADE_STOPS, routeStubs, type LonLat } from './stubs'

// A straight east–west route about 10 km long at Seattle's latitude.
const M_PER_DEG_LON = 111_320 * Math.cos((47.5 * Math.PI) / 180)
const lonAt = (m: number) => -122.4 + m / M_PER_DEG_LON
const LINE: LonLat[] = Array.from({ length: 11 }, (_, k) => [lonAt(k * 1000), 47.6])
const stopAt = (id: string, m: number, offsetDeg = 0) => ({ stopId: id, lon: lonAt(m), lat: 47.6 + offsetDeg })
/** The route's own stops every `spacing` metres. */
const routeStops = (spacing: number): LonLat[] => Array.from({ length: Math.floor(10_000 / spacing) + 1 }, (_, k) => [lonAt(k * spacing), 47.6])
const lengthOf = (coords: LonLat[]) => coords.slice(1).reduce((sum, c, i) => sum + Math.abs(c[0] - coords[i][0]) * M_PER_DEG_LON, 0)
const solid = (stub: ReturnType<typeof routeStubs>[number]) => stub.pieces.filter((p) => p.core).reduce((sum, p) => sum + lengthOf(p.coordinates), 0)
const fading = (stub: ReturnType<typeof routeStubs>[number]) => stub.pieces.filter((p) => !p.core).reduce((sum, p) => sum + lengthOf(p.coordinates), 0)

describe('route stubs', () => {
  it('fades out over the next FADE_STOPS of the route’s stops in each direction', () => {
    // The tapped stop is one of the route's stops (every 300 m), so 5 stops on is 1,500 m either way.
    const [stub] = routeStubs('r', [LINE], [stopAt('a', 4800)], routeStops(300))
    expect(solid(stub)).toBe(0)
    expect(fading(stub)).toBeCloseTo(2 * FADE_STOPS * 300, -1)
  })

  it('fades longer on an express route with stops far apart', () => {
    const [local] = routeStubs('r', [LINE], [stopAt('a', 5000)], routeStops(300))
    const [express] = routeStubs('r', [LINE], [stopAt('a', 5000)], routeStops(700))
    expect(fading(express)).toBeGreaterThan(fading(local) * 1.5)
  })

  it('fades gradually, in many steps from nearly solid to nearly clear', () => {
    const [stub] = routeStubs('r', [LINE], [stopAt('a', 5000)], routeStops(300))
    const opacities = stub.pieces.map((p) => p.opacity)
    expect(opacities).toHaveLength(2 * FADE_STEP_COUNT)
    expect(Math.max(...opacities)).toBeGreaterThan(0.9)
    expect(Math.min(...opacities)).toBeLessThan(0.1)
  })

  it('draws one solid span from the outermost stop to the outermost stop', () => {
    const stubs = routeStubs('r', [LINE], [stopAt('a', 3000), stopAt('b', 3600), stopAt('c', 8000)], routeStops(300))
    expect(stubs).toHaveLength(1)
    expect(stubs[0].stopIds).toEqual(['a', 'b', 'c'])
    expect(solid(stubs[0])).toBeCloseTo(5000, -1)
  })

  it('uses a fixed fade when the route’s stops are unknown, and stops at the end of the route', () => {
    const [middle] = routeStubs('r', [LINE], [stopAt('a', 5000)])
    expect(fading(middle)).toBeCloseTo(2 * FADE_FALLBACK_M, -1)
    // One stop from the start of the route: the fade toward the start ends where the route does.
    const [nearEnd] = routeStubs('r', [LINE], [stopAt('a', 300)], routeStops(300))
    expect(fading(nearEnd)).toBeCloseTo(300 + FADE_STOPS * 300, -1)
  })

  it('skips stops far from the route', () => {
    expect(routeStubs('r', [LINE], [stopAt('far', 5000, 0.01)])).toEqual([])
  })

  it("doesn't double up stubs on a route's two directions", () => {
    const back = [...LINE].reverse()
    const stubs = routeStubs('r', [LINE, back], [stopAt('a', 3000), stopAt('b', 3500, 0.0002)])
    expect(stubs).toHaveLength(1)
  })

  it('keeps a one-way couplet (directions a block apart) as one span', () => {
    const otherStreet: LonLat[] = LINE.map(([lon, lat]) => [lon, lat + 0.0007]) // ~75 m north
    const stubs = routeStubs('r', [LINE, otherStreet.reverse()], [stopAt('a', 2000), stopAt('b', 6000, 0.0007), stopAt('c', 4000)])
    expect(stubs).toHaveLength(1)
    expect(stubs[0].stopIds.sort()).toEqual(['a', 'b', 'c'])
  })
})
