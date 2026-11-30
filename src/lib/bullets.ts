import { readableTextOn } from './colors'
import type { Route } from './transit-data'

/** GTFS route types drawn as circles, like rail bullets on station signs. Buses get rounded squares. */
const ROUND_TYPES = new Set([0, 1, 2, 4, 5, 6, 7, 12])

export type Bullet = { text: string; color: string; textColor: string; round: boolean }

/** "1 Line" → "1", "E Line" → "E", "Sounder South" → "Soun", "10" → "10". */
export function bulletText(label: string) {
  const trimmed = label.replace(/\s+Line$/i, '').trim()
  if (trimmed.length <= 4) return trimmed
  return trimmed.split(/[\s-]+/)[0].slice(0, 4)
}

export function bulletFor(route: Route | null, label: string, color: string): Bullet {
  return { text: bulletText(label), color, textColor: readableTextOn(color), round: route ? ROUND_TYPES.has(route.type) : /line$/i.test(label) }
}
