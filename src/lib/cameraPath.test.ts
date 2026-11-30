import { describe, expect, it } from 'vitest'
import { cameraTimeline, moveAt } from './cameraPath'

const cam = (lng: number, lat: number, zoom: number) => ({ lng, lat, zoom })

describe('camera moves', () => {
  const from = cam(-122.33, 47.6, 12)
  const to = cam(-122.2, 47.66, 10)

  it('starts and ends at rest, exactly on the planned views', () => {
    expect(moveAt(from, to, 0).lat).toBeCloseTo(from.lat, 9)
    expect(moveAt(from, to, 1).lng).toBeCloseTo(to.lng, 9)
    expect(moveAt(from, to, 1).zoom).toBeCloseTo(to.zoom, 9)
    const v = (u: number) => Math.abs(moveAt(from, to, u + 0.001).lng - moveAt(from, to, u).lng) / 0.001
    expect(v(0)).toBeLessThan(1e-4)
    expect(v(0.999)).toBeLessThan(1e-4)
  })

  it('pans mostly once the view is wide when zooming out (and early when zooming in)', () => {
    const half = (a: typeof from, b: typeof from) => (moveAt(a, b, 0.5).lng - a.lng) / (b.lng - a.lng)
    expect(half(from, to)).toBeLessThan(0.5)
    expect(half(to, from)).toBeGreaterThan(0.5)
  })

  it('never overshoots', () => {
    for (let u = 0; u <= 1; u += 0.02) {
      const p = moveAt(from, to, u)
      expect(p.lng).toBeGreaterThanOrEqual(from.lng - 1e-9)
      expect(p.lng).toBeLessThanOrEqual(to.lng + 1e-9)
      expect(p.zoom).toBeLessThanOrEqual(12 + 1e-9)
      expect(p.zoom).toBeGreaterThanOrEqual(10 - 1e-9)
    }
  })

  it('holds each view between moves', () => {
    const line = cameraTimeline(from, [{ start: 2, end: 4, from, to, arc: 0 }])
    expect(line.at(0)).toEqual(from)
    expect(line.at(1.99)).toEqual(from)
    expect(line.at(5)).toEqual(to)
    expect(line.views.map((v) => v.t)).toEqual([0, 2])
  })
})
