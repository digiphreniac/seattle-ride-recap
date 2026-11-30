import { describe, expect, it } from 'vitest'
import { ARRIVE_MS, ARRIVE_SCALE, LEAVE_MS, MapFx, type FxTap } from './mapFx'

const tap = (stopId: string, extra: Partial<FxTap> = {}): FxTap => ({
  stopId,
  at: [-122.33 + stopId.length * 0.001, 47.6],
  radius: 4.5,
  rail: false,
  name: stopId,
  firstVisit: false,
  transfer: false,
  untilNext: 1000,
  label: true,
  ...extra,
})
const kinds = (fx: MapFx, wall: number) => fx.features(wall).map((f) => f.properties.kind)
const reticles = (fx: MapFx, wall: number) => fx.features(wall).filter((f) => f.properties.kind === 'now')

describe('replay map effects', () => {
  it('locks a fixed-size reticle on at each tap, then holds it still until the next tap', () => {
    const fx = new MapFx({ reducedMotion: () => false })
    fx.tap(tap('a'), 0)
    expect(reticles(fx, 1)[0].properties.scale).toBeCloseTo(ARRIVE_SCALE, 1)
    expect(reticles(fx, ARRIVE_MS + 1)[0].properties).toMatchObject({ scale: 1, opacity: 1 })
    expect(reticles(fx, 60_000)[0].properties).toMatchObject({ scale: 1, opacity: 1 })
    expect(fx.active(60_000)).toBe(false)
  })

  it('fades the previous reticle out as the next one locks on, then keeps exactly one', () => {
    const fx = new MapFx({ reducedMotion: () => false })
    fx.tap(tap('a'), 0)
    fx.tap(tap('bb'), 5000)
    expect(reticles(fx, 5000 + LEAVE_MS / 2)).toHaveLength(2)
    expect(reticles(fx, 5000 + LEAVE_MS + 1)).toHaveLength(1)
    expect(reticles(fx, 5000 + LEAVE_MS + 1)[0].geometry.coordinates).toEqual(tap('bb').at)
  })

  it('keeps the name plate with the reticle until the next tap, which fades it', () => {
    const fx = new MapFx({ reducedMotion: () => false })
    fx.tap(tap('a', { untilNext: null }), 0)
    expect(kinds(fx, 30_000)).toContain('label')
    fx.tap(tap('bb', { label: false }), 30_000)
    const labels = fx.features(30_050).filter((f) => f.properties.kind === 'label')
    expect(labels).toHaveLength(1)
    expect(labels[0].properties.opacity).toBeLessThan(1)
    expect(fx.features(30_000 + LEAVE_MS + 1).filter((f) => f.properties.kind === 'label')).toHaveLength(0)
  })

  it('gives first visits a scale-in and one expanding ring; repeats get only the lock-on', () => {
    const fx = new MapFx({ reducedMotion: () => false })
    fx.tap(tap('a', { firstVisit: true }), 0)
    expect(kinds(fx, 50)).toEqual(expect.arrayContaining(['appear', 'ring', 'now', 'label']))
    expect(fx.appearingIds(50).has('a')).toBe(true)
    fx.tap(tap('bb'), 2000)
    expect(kinds(fx, 2050)).not.toContain('ring')
    expect(kinds(fx, 2050)).not.toContain('appear')
  })

  it('draws a transfer connector only from a different stop within 2 km', () => {
    const fx = new MapFx({ reducedMotion: () => false })
    fx.tap(tap('bb', { transfer: true, previous: { stopId: 'a', at: [-122.331, 47.6] } }), 0)
    expect(kinds(fx, 10)).toContain('connector')
    fx.tap(tap('ccc', { transfer: true, previous: { stopId: 'x', at: [-122.0, 47.9] } }), 2000)
    expect(kinds(fx, 2010)).not.toContain('connector')
  })

  it('switches to rain mode above 3 taps a second: the reticle snaps into place, nothing else', () => {
    const fx = new MapFx({ reducedMotion: () => false })
    const rain = [0, 100, 200, 300].map((t, i) => fx.tap(tap('s'.repeat(i + 1), { firstVisit: true }), t))
    expect(rain).toEqual([false, false, false, true])
    expect(reticles(fx, 300)).toHaveLength(1)
    expect(reticles(fx, 300)[0].properties).toMatchObject({ scale: 1, opacity: 1 })
  })

  it('under reduced motion, cross-fades without scaling or expanding', () => {
    const fx = new MapFx({ reducedMotion: () => true })
    fx.tap(tap('a', { firstVisit: true }), 0)
    expect(kinds(fx, 1)).not.toContain('appear')
    expect(kinds(fx, 1)).not.toContain('ring')
    expect(reticles(fx, 75)[0].properties.scale).toBe(1)
    expect(reticles(fx, 75)[0].properties.opacity).toBeCloseTo(0.5, 1)
  })
})
