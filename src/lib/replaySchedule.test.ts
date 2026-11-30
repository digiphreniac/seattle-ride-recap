import { describe, expect, it } from 'vitest'
import {
  ARRIVE_LEAD_S,
  BEAT_FLOOR_S,
  BUDGET_S,
  buildSchedule,
  gapPhrase,
  GAP_MAX_S,
  moveWindow,
  replayTimeAt,
  RING_CALM_S,
  scheduleTimeAt,
} from './replaySchedule'
import type { Ride } from './stats'

const MIN = 60_000
const DAY = 24 * 60 * MIN
const base = Date.parse('2026-03-02T07:00:00')
const CAPITOL_HILL: [number, number] = [-122.3202, 47.6191]
const WESTLAKE: [number, number] = [-122.3369, 47.6113]
const TACOMA: [number, number] = [-122.4385, 47.2529]

const ride = (offsetMs: number, at: [number, number] | null, id = String(offsetMs)) =>
  ({
    id,
    kind: 'boarding',
    timestamp: base + offsetMs,
    dateKey: new Date(base + offsetMs).toLocaleDateString('en-CA'),
    stop: at ? { id: at.join(','), lon: at[0], lat: at[1] } : null,
  }) as unknown as Ride

describe('replay schedule', () => {
  it('clusters rides a few minutes apart into one beat', () => {
    const schedule = buildSchedule([ride(0, CAPITOL_HILL), ride(2 * MIN, WESTLAKE), ride(10 * 60 * MIN, CAPITOL_HILL)])
    expect(schedule.beats).toHaveLength(2)
    expect(schedule.beats[0].rides).toHaveLength(2)
  })

  it('gives longer gaps more time, compressed and capped', () => {
    const schedule = buildSchedule([ride(0, CAPITOL_HILL), ride(20 * MIN, WESTLAKE), ride(20 * MIN + 12 * 60 * MIN, CAPITOL_HILL), ride(200 * DAY, WESTLAKE)])
    const travel = schedule.beats.slice(0, 3).map((b) => b.realEnd - b.dwellEnd)
    expect(travel[0]).toBeLessThan(travel[1])
    expect(travel[1]).toBeLessThan(travel[2])
    expect(travel[2]).toBeLessThanOrEqual(GAP_MAX_S + 1e-9)
  })

  it('always leaves time for the camera to arrive before the ride', () => {
    const schedule = buildSchedule([ride(0, CAPITOL_HILL), ride(DAY, TACOMA), ride(2 * DAY, CAPITOL_HILL)])
    for (const beat of schedule.beats) {
      const move = moveWindow(beat)
      if (!move) continue
      expect(move.end).toBeLessThanOrEqual(beat.realEnd - ARRIVE_LEAD_S + 1e-9)
      expect(move.start).toBeGreaterThanOrEqual(Math.max(beat.dwellEnd, beat.realStart + RING_CALM_S) - 1e-9)
    }
    expect(schedule.beats[0].moveS).toBeGreaterThan(1)
  })

  it('maps schedule time to replay time monotonically, holding during dwells', () => {
    const schedule = buildSchedule([ride(0, CAPITOL_HILL), ride(3 * 60 * MIN, WESTLAKE), ride(5 * DAY, CAPITOL_HILL)])
    let previous = -Infinity
    for (let s = 0; s <= schedule.total; s += 0.05) {
      const t = replayTimeAt(schedule, s)
      expect(t).toBeGreaterThanOrEqual(previous)
      previous = t
    }
    const first = schedule.beats[0]
    expect(replayTimeAt(schedule, first.dwellEnd / 2)).toBe(first.t)
    expect(replayTimeAt(schedule, schedule.total)).toBe(schedule.beats.at(-1)!.t)
  })

  it('inverts cleanly for scrubbing', () => {
    const schedule = buildSchedule([ride(0, CAPITOL_HILL), ride(3 * 60 * MIN, WESTLAKE), ride(5 * DAY, CAPITOL_HILL)])
    for (const time of [base + 30 * MIN, base + 2 * DAY, base + 4.5 * DAY]) {
      expect(Math.abs(replayTimeAt(schedule, scheduleTimeAt(schedule, time)) - time)).toBeLessThan(5 * MIN)
    }
  })

  it('keeps long histories within the time budget', () => {
    const rides = Array.from({ length: 1500 }, (_, i) => ride(i * 13 * 60 * MIN, i % 2 ? CAPITOL_HILL : WESTLAKE))
    const schedule = buildSchedule(rides)
    // 1,500 rides compress to well under 15 minutes (each beat still at least BEAT_FLOOR_S).
    expect(schedule.total).toBeLessThan(BUDGET_S * 2.5)
    expect(schedule.total / schedule.beats.length).toBeGreaterThanOrEqual(BEAT_FLOOR_S - 1e-9)
  })

  it('describes gaps in plain words', () => {
    expect(gapPhrase(10 * 60 * MIN)).toBe('Ride by ride')
    expect(gapPhrase(9 * DAY)).toBe('Skipping 9 days')
    expect(gapPhrase(21 * DAY)).toBe('Skipping 3 weeks')
    expect(gapPhrase(150 * DAY)).toBe('Skipping 5 months')
    expect(gapPhrase(800 * DAY)).toBe('Skipping 2 years')
  })
})

describe('camera shots', () => {
  const HOUR = 60 * MIN
  // Route 45 stops (Loyal Heights – U District), downtown, Redmond, a few neighborhoods.
  const LOYAL_HEIGHTS: [number, number] = [-122.3867, 47.6839]
  const U_DISTRICT: [number, number] = [-122.3138, 47.6603]
  const DOWNTOWN = WESTLAKE
  const REDMOND: [number, number] = [-122.1321, 47.6708]
  const COLUMBIA_CITY: [number, number] = [-122.2924, 47.5597]
  const BALLARD: [number, number] = [-122.3837, 47.6687]
  const moves = (rides: Ride[]) => buildSchedule(rides).beats.filter((b) => b.moveS > 0)
  /** One day per entry: a morning ride at the first stop, an evening ride at the second. */
  const commute = (days: Array<[[number, number], [number, number]]>) =>
    days.flatMap(([morning, evening], d) => [ride(d * 24 * HOUR, morning), ride(d * 24 * HOUR + 10 * HOUR, evening)])

  it('holds still through a daily commute (e.g. the 45 every day)', () => {
    expect(moves(commute(Array.from({ length: 12 }, () => [LOYAL_HEIGHTS, U_DISTRICT])))).toHaveLength(0)
  })

  it('frames downtown and Redmond together for that commute', () => {
    const rides = commute(Array.from({ length: 8 }, () => [DOWNTOWN, REDMOND]))
    expect(moves(rides)).toHaveLength(0)
    const frame = buildSchedule(rides).beats[0].sceneFrame!
    expect(frame).toContainEqual(DOWNTOWN)
    expect(frame).toContainEqual(REDMOND)
  })

  it('shows a journey together with the usual area, then settles back', () => {
    const days: Array<[[number, number], [number, number]]> = [
      ...Array.from({ length: 6 }, () => [CAPITOL_HILL, DOWNTOWN] as [[number, number], [number, number]]),
      [CAPITOL_HILL, TACOMA],
      ...Array.from({ length: 4 }, () => [CAPITOL_HILL, DOWNTOWN] as [[number, number], [number, number]]),
    ]
    const trip = moves(commute(days))
    expect(trip).toHaveLength(2)
    expect(trip[0].frame).toContainEqual(TACOMA)
    expect(trip[0].frame).toContainEqual(DOWNTOWN)
  })

  it('moves to new neighborhoods on days that go somewhere different', () => {
    const days: Array<[[number, number], [number, number]]> = [
      [CAPITOL_HILL, DOWNTOWN],
      [BALLARD, LOYAL_HEIGHTS],
      [COLUMBIA_CITY, COLUMBIA_CITY],
      [CAPITOL_HILL, DOWNTOWN],
    ]
    expect(moves(commute(days)).length).toBeGreaterThanOrEqual(2)
  })

  it('only moves overnight, never in the middle of a day', () => {
    const rides = commute([[CAPITOL_HILL, DOWNTOWN], [BALLARD, LOYAL_HEIGHTS], [COLUMBIA_CITY, CAPITOL_HILL]])
    for (const beat of buildSchedule(rides).beats.filter((b) => b.moveS > 0)) {
      expect(beat.rides[0].dateKey).not.toBe(buildSchedule(rides).beats[beat.index + 1].rides[0].dateKey)
    }
  })
})
