import type { Route, Stop, TransitIndex } from '../transit-data'
import { cleanStopQuery, matchText, normalizeSearchText, scoreText, stopSearchTerms } from './location'
import type { OrcaEvent } from './parse'

/** ORCA "Agency" column → transit data agency id. */
const AGENCY_IDS: Array<[RegExp, string]> = [
  [/king county|metro/i, 'kcm'],
  [/sound transit/i, 'st'],
  [/community transit/i, 'ct'],
  [/pierce/i, 'pt'],
  [/everett/i, 'et'],
  [/kitsap/i, 'kt'],
  [/ferr/i, 'wsf'],
  [/monorail/i, 'mono'],
]

/**
 * Services ORCA lists under one agency but published in another agency's feed (agency → feeds to
 * also search): ST Express buses are in the operators' feeds, and ORCA lists the Seattle Monorail
 * under King County Metro.
 */
const OPERATED_BY: Record<string, string[]> = {
  st: ['kcm', 'ct', 'pt'],
  kcm: ['mono'],
}

/** Line labels ORCA uses that don't resemble any published route name. Values are route labels to look for. */
const LINE_ALIASES: Record<string, string[]> = {
  'link light rail': ['1 Line', '2 Line'],
  // ORCA's name for 2 Line taps at Eastside stations. ("Redmond - Seattle" is the ST Express 545 bus.)
  'east link': ['2 Line'],
  // ST Express 512, run by Community Transit.
  'everett lynnwood': ['512'],
}

export function agencyIdFor(orcaAgency: string) {
  return AGENCY_IDS.find(([pattern]) => pattern.test(orcaAgency))?.[1] ?? null
}

export type Placement = {
  stop: Stop | null
  route: Route | null
  /** How the stop was found. `none` means it couldn't be placed. */
  source: 'manual' | 'verified' | 'matched' | 'none'
  score: number
}

/** A key that identifies one ORCA location string, used for caching and for the user's manual picks. */
export function locationKey(rawLocation: string) {
  return normalizeSearchText(rawLocation)
}

export function createMatcher(index: TransitIndex) {
  const routeCache = new Map<string, Route[]>()

  /** Published routes that an ORCA line label most likely refers to (several when ambiguous, e.g. "Link Light Rail"). */
  function resolveRoutes(lineLabel: string, orcaAgency: string): Route[] {
    const cacheKey = `${orcaAgency}|${lineLabel}`
    const cached = routeCache.get(cacheKey)
    if (cached) return cached

    const label = matchText(lineLabel)
    const agency = agencyIdFor(orcaAgency)
    // Look only in the ride's own agency, plus the feeds that publish its services (OPERATED_BY). Never borrow another
    // agency's route by number: a retired Metro 271 is not Community Transit's 271 to Gold Bar.
    // An unknown agency searches everything.
    const pools = agency
      ? [index.routes.filter((route) => route.agency === agency), index.routes.filter((route) => (OPERATED_BY[agency] ?? []).includes(route.agency))]
      : [index.routes]
    let result: Route[] = []

    for (const pool of pools) {
      result = bestRoutes(label, pool)
      if (result.length) break
    }

    routeCache.set(cacheKey, result)
    return result
  }

  function findStop(event: OrcaEvent, routes: Route[]): { stop: Stop; score: number } | null {
    const terms = stopSearchTerms(event.stopLabel, event.stopQuery)
    if (!terms.length) return null

    const best = (candidates: Iterable<Stop>) => {
      let top: Stop | null = null
      let topScore = 0
      for (const stop of candidates) {
        for (const term of terms) {
          const score = scoreText(term.text, stop.search, stop.tokens) * term.weight
          if (score > topScore) {
            topScore = score
            top = stop
          }
        }
      }
      return top ? { stop: top, score: topScore } : null
    }

    // A stop on the route is the strongest signal, but ORCA's route can be stale, so a much
    // better name match elsewhere in the agency wins.
    const onRoute = routes.length ? best(new Set(routes.flatMap((route) => index.stopsByRoute.get(route.id) ?? []))) : null
    if (onRoute && onRoute.score >= 0.9) return onRoute

    const agency = agencyIdFor(event.agency)
    const agencyStops = agency ? index.stopsByAgency.get(agency) : undefined
    const nearby = (agencyStops && best(agencyStops)) || best(index.stops)
    if (nearby && nearby.score >= 0.9) return nearby
    if (onRoute && onRoute.score >= 0.5) return onRoute
    if (nearby && nearby.score >= 0.75) return nearby
    // ST Express stops live in other agencies' feeds.
    const anywhere = agencyStops ? best(index.stops) : null
    return anywhere && anywhere.score >= 0.75 ? anywhere : null
  }

  function place(event: OrcaEvent, manualPicks: Record<string, string>): Placement {
    const routes = event.lineLabel ? resolveRoutes(event.lineLabel, event.agency) : []
    const routeFor = (stop: Stop | null) => {
      if (routes.length <= 1 || !stop) return routes[0] ?? null
      return routes.find((route) => stop.routes.includes(route)) ?? routes[0]
    }

    if (event.locationKind !== 'stop') {
      return { stop: null, route: routes[0] ?? null, source: 'none', score: 0 }
    }

    const key = locationKey(event.rawLocation)
    const manual = index.stopsById.get(manualPicks[key] ?? '')
    if (manual) return { stop: manual, route: routeFor(manual), source: 'manual', score: 1 }

    const verifiedId =
      index.verifiedLocations[key] ?? index.verifiedLocations[normalizeSearchText(cleanStopQuery(event.rawLocation))]
    const verified = index.stopsById.get(verifiedId ?? '')
    // Older verified entries sometimes point at a bus bay next to a rail station; trust them only on the right route.
    const verifiedFits = verified && (!routes.length || routes.some((route) => verified.routes.includes(route)))
    if (verified && verifiedFits) return { stop: verified, route: routeFor(verified), source: 'verified', score: 1 }

    const found = findStop(event, routes)
    if (found) return { stop: found.stop, route: routeFor(found.stop), source: 'matched', score: found.score }
    if (verified) return { stop: verified, route: routeFor(verified), source: 'verified', score: 1 }

    return { stop: null, route: routes[0] ?? null, source: 'none', score: 0 }
  }

  return { place, resolveRoutes }
}

function bestRoutes(label: string, pool: Route[]) {
  if (!label) return []
  const aliases = LINE_ALIASES[label]
  if (aliases) {
    const wanted = new Set(aliases.map(matchText))
    const aliased = pool.filter((route) => wanted.has(route.searchShort) || wanted.has(route.searchLong))
    if (aliased.length) return aliased
  }

  let result: Route[] = []
  let bestScore = 0
  for (const route of pool) {
    const score = scoreRouteLabel(label, route)
    if (score > bestScore) {
      bestScore = score
      result = [route]
    } else if (score === bestScore && score > 0) {
      result.push(route)
    }
  }
  return bestScore >= 64 ? result : []
}

function includesWholeToken(haystack: string, needle: string) {
  if (!needle) return false
  return ` ${haystack} `.includes(` ${needle} `)
}

/** Ported from the original app: how well an ORCA line label names a published route (0–100). */
function scoreRouteLabel(label: string, route: Route) {
  const short = route.searchShort
  const long = route.searchLong
  const numericLabel = /^\d+$/.test(label)
  const firstToken = label.split(' ')[0] ?? ''

  // Longer short names win ties, so "1 Line" beats "1".
  const tieBreak = short.length / 100

  if (label === short || label === long) return 100
  if (short && label.startsWith(`${short} `) && /^\w/.test(short)) return 96 + tieBreak
  if (short && includesWholeToken(label, short)) return 90 + tieBreak
  if (long && includesWholeToken(label, long)) return 88
  if (!numericLabel && short && !/^\d+$/.test(short) && label.includes(short)) return 80
  if (!numericLabel && long && label.includes(long)) return 76
  if (firstToken && short === firstToken) return 70
  return 0
}
