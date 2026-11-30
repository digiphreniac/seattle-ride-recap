import { blendColors, routeColor } from './colors'
import { normalizeSearchText } from './orca/location'
import type { Placement } from './orca/match'
import type { OrcaEvent } from './orca/parse'
import type { Route, Stop } from './transit-data'

/** An ORCA event plus where we think it happened. */
export type Ride = OrcaEvent & {
  stop: Stop | null
  route: Route | null
  routeKey: string
  routeLabel: string
  color: string
  placementSource: Placement['source']
}

export function toRide(event: OrcaEvent, placement: Placement): Ride {
  const routeLabel = placement.route?.label ?? event.lineLabel
  return {
    ...event,
    stop: placement.stop,
    route: placement.route,
    routeKey: placement.route?.id ?? (event.lineLabel ? `orca:${normalizeSearchText(event.lineLabel)}` : ''),
    routeLabel,
    color: routeColor(placement.route, routeLabel),
    placementSource: placement.source,
  }
}

export const isRide = (event: OrcaEvent) => event.kind === 'boarding' || event.kind === 'transfer'
export const isBoarding = (event: OrcaEvent) => event.kind === 'boarding'
/** What a ride cost: the charge at tap-on, less any refund from tapping off (see OrcaEvent.refund). */
const fareOf = (event: OrcaEvent) =>
  event.amount != null && event.amount < 0 && event.kind !== 'load' ? Math.max(0, Math.round((-event.amount - (event.refund ?? 0)) * 100) / 100) : 0

const DAY_MS = 24 * 60 * 60 * 1000

export function daysInRange(startKey: string, endKey: string) {
  if (!startKey || !endKey) return 0
  return Math.round((dateFromKey(endKey).getTime() - dateFromKey(startKey).getTime()) / DAY_MS) + 1
}

export function summarize(rides: Ride[], startKey: string, endKey: string) {
  const boardings = rides.filter(isBoarding)
  const transfers = rides.filter((ride) => ride.kind === 'transfer')
  const spent = rides.reduce((sum, ride) => sum + fareOf(ride), 0)
  const days = Math.max(1, daysInRange(startKey, endKey))
  const ridingDays = new Set(boardings.map((ride) => ride.dateKey)).size
  const placeable = rides.filter((ride) => isRide(ride) && ride.locationKind === 'stop')
  const placed = placeable.filter((ride) => ride.stop)

  return {
    rides: boardings.length,
    transfers: transfers.length,
    spent,
    days,
    ridingDays,
    perDay: boardings.length / days,
    perWeek: boardings.length / (days / 7),
    perMonth: boardings.length / (days / 30.4375),
    perRidingDay: ridingDays ? boardings.length / ridingDays : 0,
    spendPerDay: spent / days,
    averageFare: boardings.length ? spent / boardings.length : 0,
    transfersPerWeek: transfers.length / (days / 7),
    transferShare: boardings.length + transfers.length ? transfers.length / (boardings.length + transfers.length) : 0,
    stops: new Set(placed.map((ride) => ride.stop!.id)).size,
    routes: new Set(rides.filter(isRide).map((ride) => ride.routeKey).filter(Boolean)).size,
    agencies: new Set(rides.filter(isRide).map((ride) => ride.agency).filter(Boolean)).size,
    placeable: placeable.length,
    placed: placed.length,
  }
}

export type Summary = ReturnType<typeof summarize>

export type RouteTotal = { key: string; label: string; color: string; route: Route | null; count: number }

/** Rides per route, most first. Boardings only, unless `withTransfers` (a line reached only by transferring still counts). */
export function routeTotals(rides: Ride[], withTransfers = false): RouteTotal[] {
  const totals = new Map<string, RouteTotal>()
  for (const ride of rides) {
    if (!(withTransfers ? isRide(ride) : isBoarding(ride)) || !ride.routeKey) continue
    const total = totals.get(ride.routeKey)
    if (total) total.count += 1
    else totals.set(ride.routeKey, { key: ride.routeKey, label: ride.routeLabel, color: ride.color, route: ride.route, count: 1 })
  }
  return [...totals.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

export type StopTotal = {
  stop: Stop
  count: number
  color: string
  routes: RouteTotal[]
  first: number
  last: number
}

/** Rides and transfers per placed stop, most used first. */
export function stopTotals(rides: Ride[]): StopTotal[] {
  const groups = new Map<string, { stop: Stop; rides: Ride[] }>()
  for (const ride of rides) {
    if (!ride.stop || !isRide(ride)) continue
    const group = groups.get(ride.stop.id)
    if (group) group.rides.push(ride)
    else groups.set(ride.stop.id, { stop: ride.stop, rides: [ride] })
  }

  return [...groups.values()]
    .map(({ stop, rides: stopRides }) => {
      const routes = routeTotals(stopRides.map((ride) => ({ ...ride, kind: 'boarding' as const })))
      return {
        stop,
        count: stopRides.length,
        routes,
        color: routes.length ? blendColors(routes.slice(0, 3).map((route) => ({ color: route.color, weight: route.count }))) : '#0F766E',
        first: Math.min(...stopRides.map((ride) => ride.timestamp)),
        last: Math.max(...stopRides.map((ride) => ride.timestamp)),
      }
    })
    .sort((a, b) => b.count - a.count || a.stop.name.localeCompare(b.stop.name))
}

export type Connection = { key: string; from: RouteTotal; to: RouteTotal; count: number }

/** Same-day route changes where one leg was a transfer, e.g. "10 → 1 Line". Expects rides sorted by time. */
export function connections(sortedRides: Ride[]): Connection[] {
  const totals = new Map<string, Connection>()
  let previous: Ride | null = null
  for (const ride of sortedRides) {
    if (!isRide(ride) || !ride.routeKey) {
      previous = null
      continue
    }
    if (
      previous &&
      previous.dateKey === ride.dateKey &&
      previous.routeKey !== ride.routeKey &&
      (previous.kind === 'transfer' || ride.kind === 'transfer')
    ) {
      const key = `${previous.routeKey}→${ride.routeKey}`
      const existing = totals.get(key)
      if (existing) existing.count += 1
      else
        totals.set(key, {
          key,
          from: { key: previous.routeKey, label: previous.routeLabel, color: previous.color, route: previous.route, count: 0 },
          to: { key: ride.routeKey, label: ride.routeLabel, color: ride.color, route: ride.route, count: 0 },
          count: 1,
        })
    }
    previous = ride
  }
  return [...totals.values()].sort((a, b) => b.count - a.count)
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

const weekdayIndex = (timestamp: number) => (new Date(timestamp).getDay() + 6) % 7

export function byHour(rides: Ride[]) {
  const counts = Array.from({ length: 24 }, () => 0)
  for (const ride of rides) if (isBoarding(ride)) counts[new Date(ride.timestamp).getHours()] += 1
  return counts
}

export function byWeekday(rides: Ride[]) {
  const counts = Array.from({ length: 7 }, () => 0)
  for (const ride of rides) if (isBoarding(ride)) counts[weekdayIndex(ride.timestamp)] += 1
  return counts
}

export function byDayOfMonth(rides: Ride[]) {
  const counts = Array.from({ length: 31 }, () => 0)
  for (const ride of rides) if (isBoarding(ride)) counts[new Date(ride.timestamp).getDate() - 1] += 1
  return counts
}

/** 7 × 24 grid of ride counts, Monday first. */
export function heatmap(rides: Ride[]) {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
  for (const ride of rides) {
    if (!isBoarding(ride)) continue
    grid[weekdayIndex(ride.timestamp)][new Date(ride.timestamp).getHours()] += 1
  }
  return grid
}

export function monthlyByYear(rides: Ride[]) {
  const years = new Map<number, number[]>()
  for (const ride of rides) {
    if (!isBoarding(ride)) continue
    const [year, month] = ride.dateKey.split('-').map(Number)
    const counts = years.get(year) ?? Array.from({ length: 12 }, () => 0)
    counts[month - 1] += 1
    years.set(year, counts)
  }
  return [...years.entries()].sort(([a], [b]) => a - b).map(([year, counts]) => ({ year, counts }))
}

/**
 * Running total of rides for every calendar day from startKey to endKey (days with no rides
 * included), so the line is spaced by real time rather than by riding days.
 */
export function cumulativeByDay(rides: Ride[], startKey: string, endKey: string) {
  const perDay = new Map<string, number>()
  for (const ride of rides) if (isBoarding(ride)) perDay.set(ride.dateKey, (perDay.get(ride.dateKey) ?? 0) + 1)
  if (!startKey || !endKey) return []
  const points: Array<{ dateKey: string; total: number }> = []
  let running = 0
  for (const day = dateFromKey(startKey); dateKeyOf(day) <= endKey; day.setDate(day.getDate() + 1)) {
    const dateKey = dateKeyOf(day)
    running += perDay.get(dateKey) ?? 0
    points.push({ dateKey, total: running })
  }
  return points
}

/** Rides per weekday for each calendar week (Monday start), oldest first. */
export function weeks(rides: Ride[]) {
  const map = new Map<string, number[]>()
  for (const ride of rides) {
    if (!isBoarding(ride)) continue
    const key = weekStartKey(ride.dateKey)
    const counts = map.get(key) ?? Array.from({ length: 7 }, () => 0)
    counts[weekdayIndex(ride.timestamp)] += 1
    map.set(key, counts)
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([start, counts]) => ({ start, counts }))
}

/** Most consecutive calendar days with at least one ride. */
export function longestStreak(rides: Ride[]) {
  const days = [...new Set(rides.filter(isBoarding).map((ride) => ride.dateKey))].sort()
  let best = { days: 0, start: '', end: '' }
  let runStart = 0
  for (let i = 0; i < days.length; i += 1) {
    if (i > 0 && daysInRange(days[i - 1], days[i]) !== 2) runStart = i
    const length = i - runStart + 1
    if (length > best.days) best = { days: length, start: days[runStart], end: days[i] }
  }
  return best
}

/** The calendar day with the most rides (the earliest one on a tie). */
export function busiestDay(rides: Ride[]) {
  const perDay = new Map<string, number>()
  for (const ride of rides) if (isBoarding(ride)) perDay.set(ride.dateKey, (perDay.get(ride.dateKey) ?? 0) + 1)
  let best: { dateKey: string; count: number } | null = null
  for (const [dateKey, count] of [...perDay].sort(([a], [b]) => a.localeCompare(b))) {
    if (!best || count > best.count) best = { dateKey, count }
  }
  return best
}

export type MonthSavings = { month: string; fares: number; rides: number; passPrice: number; saved: number }

/**
 * Compare what was paid in fares each full month with a monthly PugetPass.
 * A PugetPass costs 36 × its fare value; we size it to the fare paid most often.
 */
export function passSavings(rides: Ride[]) {
  // A ride a monthly pass paid for counts at the pass's fare level: what it would have cost per ride.
  const valueOf = (ride: Ride) => fareOf(ride) || passFareOf(ride)
  const fares = rides.filter((ride) => isBoarding(ride) && valueOf(ride) > 0)
  if (!fares.length) return null

  const fareCounts = new Map<number, number>()
  for (const ride of fares) {
    const fare = Math.round(valueOf(ride) * 100) / 100
    fareCounts.set(fare, (fareCounts.get(fare) ?? 0) + 1)
  }
  const passValue = [...fareCounts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
  const passPrice = Math.round(passValue * 36 * 100) / 100

  const months = new Map<string, { fares: number; rides: number }>()
  for (const ride of rides) {
    if (!isBoarding(ride)) continue
    const month = ride.dateKey.slice(0, 7)
    const entry = months.get(month) ?? { fares: 0, rides: 0 }
    entry.fares += valueOf(ride)
    entry.rides += 1
    months.set(month, entry)
  }

  // Ignore the first and last month when they are partial, so they don't understate spending.
  const keys = [...months.keys()].sort()
  const firstDay = rides.reduce((min, ride) => (ride.dateKey < min ? ride.dateKey : min), '9999')
  const lastDay = rides.reduce((max, ride) => (ride.dateKey > max ? ride.dateKey : max), '')
  const complete = keys.filter((month, i) => {
    if (i === 0 && Number(firstDay.slice(8)) > 3) return false
    if (i === keys.length - 1 && Number(lastDay.slice(8)) < daysInMonth(month) - 3) return false
    return true
  })
  const usable = (complete.length ? complete : keys).slice(-6)

  const byMonth: MonthSavings[] = usable.map((month) => {
    const entry = months.get(month)!
    return { month, ...entry, passPrice, saved: entry.fares - passPrice }
  })
  return {
    passValue,
    passPrice,
    breakEvenRides: Math.ceil(passPrice / passValue),
    months: byMonth,
    monthsAhead: byMonth.filter((month) => month.saved > 0).length,
    totalSaved: byMonth.reduce((sum, month) => sum + Math.max(0, month.saved), 0),
  }
}

export type PassSavings = NonNullable<ReturnType<typeof passSavings>>

/** The fare level of the monthly PugetPass that paid for a ride ("Boarding, PugetPass $3.00, Pass valid until …"); 0 if none. */
export function passFareOf(ride: OrcaEvent) {
  if (ride.amount !== 0 || /all-day/i.test(ride.activity)) return 0
  const match = ride.activity.match(/PugetPass \$(\d+(?:\.\d+)?)/i)
  return match ? Number(match[1]) : 0
}

export function dateFromKey(key: string) {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day)
}

export function dateKeyOf(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function weekStartKey(dateKey: string) {
  const date = dateFromKey(dateKey)
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  return dateKeyOf(date)
}

function daysInMonth(monthKey: string) {
  const [year, month] = monthKey.split('-').map(Number)
  return new Date(year, month, 0).getDate()
}
