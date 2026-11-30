/**
 * ORCA location strings look like `Line: 10 Capitol Hill - Downtown Seattle, Stop: 3rd Ave & Pine St`.
 * They are free text with no stop or route IDs, so everything here is about cleaning them up
 * well enough to fuzzy-match against the agencies' published (GTFS) names.
 */

/** Words too common to tell stops apart. Street suffixes and directions are on both sides of most intersections. */
const GENERIC_WORDS = new Set([
  'stop', 'station', 'bay', 'platform', 'bus', 'number', 'line', 'route', 'and', 'at',
  'st', 'street', 'ave', 'av', 'avenue', 'way', 'rd', 'road', 'blvd', 'pl', 'dr',
  'n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw',
])

/** Rewrites applied before normalizing, for abbreviations ORCA uses that the agencies don't. */
const TEXT_REWRITES: Array<[RegExp, string]> = [
  [/\bint'?l\b/gi, 'International'],
  [/\bintl\b/gi, 'International'],
  [/\bdist\b/gi, 'District'],
  [/\buniv\b/gi, 'University'],
  // University Street Station was renamed Symphony in 2025.
  [/\buniversity st(reet)? station\b/gi, 'Symphony'],
]

export function normalizeSearchText(value: string) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Like normalizeSearchText, but also expands ORCA's abbreviations. Used for fuzzy matching only. */
export function matchText(value: string) {
  let result = value
  for (const [pattern, replacement] of TEXT_REWRITES) result = result.replace(pattern, replacement)
  return normalizeSearchText(result)
}

export function tokenize(normalized: string) {
  return normalized.split(' ').filter((token) => token && !GENERIC_WORDS.has(token))
}

export function cleanStopQuery(value: string) {
  return value
    .replace(/^Stop:\s*/i, '')
    .replace(/\s+-\s+(Bay|Platform)\s+\w+\b/gi, '')
    .replace(/\b(Bay|Platform)\s+\w+\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export type ParsedLocation = {
  lineLabel: string
  stopLabel: string
  stopQuery: string
  /** ORCA didn't record a stop for this tap (for example, `KCM Bus`). */
  noStopRecorded: boolean
}

export function parseOrcaLocation(location: string): ParsedLocation {
  const cleaned = location.trim()
  const normalized = normalizeSearchText(cleaned)

  if (!cleaned || normalized === 'autoload') {
    return { lineLabel: '', stopLabel: '', stopQuery: '', noStopRecorded: true }
  }
  if (/^[a-z]{2,4} bus$/.test(normalized)) {
    return { lineLabel: cleaned, stopLabel: '', stopQuery: '', noStopRecorded: true }
  }

  const match = cleaned.match(/^Line:\s*(.*?)(?:,\s*Stop:\s*(.*))?$/i)
  if (match) {
    const stopLabel = (match[2] ?? '').trim()
    return { lineLabel: match[1].trim(), stopLabel, stopQuery: cleanStopQuery(stopLabel), noStopRecorded: false }
  }

  const stopLabel = cleaned.replace(/^Stop:\s*/i, '').trim()
  return { lineLabel: '', stopLabel, stopQuery: cleanStopQuery(stopLabel), noStopRecorded: false }
}

/**
 * Phrasings of a stop name worth scoring, with a weight. Each side of an intersection on its own
 * (e.g. "Pine St" from "3rd Ave & Pine St") is a weak hint, so it counts for less.
 */
export function stopSearchTerms(stopLabel: string, stopQuery: string) {
  const terms = new Map<string, number>()
  const add = (value: string, weight: number) => {
    const text = matchText(value)
    if (text && (terms.get(text) ?? 0) < weight) terms.set(text, weight)
  }
  add(stopQuery, 1)
  add(stopLabel, 1)
  for (const token of [stopLabel, stopQuery]) {
    for (const separator of [' & ', ' / ', ' - ', '@', ' at ']) {
      if (token.includes(separator)) token.split(separator).forEach((part) => add(part, 0.6))
    }
  }
  return [...terms].map(([text, weight]) => ({ text, weight }))
}

/**
 * Word-overlap score in [0, 1] between a query and a candidate name, both already passed through matchText.
 * Exact match is 1, containment is 0.95, otherwise Jaccard overlap of meaningful words plus a small prefix bonus.
 */
export function scoreText(query: string, candidate: string, candidateTokens?: Set<string>) {
  if (!query || !candidate) return 0
  if (query === candidate) return 1
  if (candidate.includes(query) || query.includes(candidate)) return 0.95

  const queryTokens = new Set(tokenize(query))
  const tokens = candidateTokens ?? new Set(tokenize(candidate))
  let overlap = 0
  for (const token of queryTokens) if (tokens.has(token)) overlap += 1
  // Same words in a different order, e.g. "Greenwood Ave N & N 85th St" vs "N 85th St & Greenwood Ave N".
  if (overlap && overlap === queryTokens.size && overlap === tokens.size) return 0.97
  const union = queryTokens.size + tokens.size - overlap
  const jaccard = union ? overlap / union : 0
  const prefix = candidate.startsWith(query) || query.startsWith(candidate) ? 0.12 : 0
  return Math.min(1, jaccard + prefix)
}
