import { describe, expect, it } from 'vitest'
import { checkFollowCamera } from './followCamera.check'
import { buildSchedule } from './replaySchedule'
import type { Ride } from './stats'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const base = Date.parse('2025-08-01T07:00:00')
const GREENWOOD: [number, number] = [-122.355, 47.6905]
const U_DISTRICT: [number, number] = [-122.3138, 47.6603]
const BELLEVUE: [number, number] = [-122.1957, 47.6152]
const TACOMA: [number, number] = [-122.4385, 47.2529]

const ride = (at: number, stop: [number, number]) =>
  ({
    id: String(at),
    kind: 'boarding',
    timestamp: base + at,
    dateKey: new Date(base + at).toLocaleDateString('en-CA'),
    stop: { id: stop.join(','), name: stop.join(','), lon: stop[0], lat: stop[1] },
  }) as unknown as Ride

/** Home days on the 45, a one-day trip somewhere, then home again (like Aug 18, 2025). */
const trip = (away: [number, number]) => [
  ...Array.from({ length: 12 }, (_, d) => [ride(d * DAY, GREENWOOD), ride(d * DAY + 9 * HOUR, U_DISTRICT)]).flat(),
  ride(12 * DAY + 6 * HOUR, away),
  ride(12 * DAY + 6.5 * HOUR, U_DISTRICT),
  ...Array.from({ length: 6 }, (_, d) => [ride((14 + d) * DAY, GREENWOOD), ride((14 + d) * DAY + 9 * HOUR, U_DISTRICT)]).flat(),
]

describe('follow camera', () => {
  for (const [name, away] of [['Bellevue', BELLEVUE], ['Tacoma', TACOMA]] as const) {
    it(`keeps every ring calm and in view on a day trip to ${name}`, () => {
      const result = checkFollowCamera(buildSchedule(trip(away)))
      expect(result.rings.filter((r) => !r.calm)).toEqual([])
    })
  }

  it('gives the trip time to be seen before heading home', () => {
    const schedule = buildSchedule(trip(BELLEVUE))
    const away = schedule.beats.find((b) => b.stops.some(([lon]) => lon === BELLEVUE[0]))!
    expect(away.highlight).toBe(true)
    expect(away.dwellEnd - away.realStart).toBeGreaterThanOrEqual(1.2)
    const moves = checkFollowCamera(schedule).moves
    expect(moves.length).toBeLessThanOrEqual(2)
    if (moves.length === 2) expect(moves[1].start - moves[0].end).toBeGreaterThanOrEqual(3)
  })
})
