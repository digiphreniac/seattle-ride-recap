import type { Route } from './transit-data'

/** Fallback brand colors for lines whose GTFS feed has no route_color. */
const LINE_COLORS: Record<string, string> = {
  'a line': '#D83B01',
  'b line': '#2D7D46',
  'c line': '#0057B8',
  'd line': '#6B4EA3',
  'e line': '#F28C28',
  'f line': '#0F766E',
  'g line': '#9B5E00',
  'h line': '#B5179E',
  '1 line': '#28813F',
  '2 line': '#007CAD',
  't line': '#F38B00',
  'n line': '#546A75',
  's line': '#7A5C3E',
}

const FALLBACKS = ['#64748B', '#6B7280', '#71717A', '#78716C', '#5B6B73', '#6D6A75']

export function routeColor(route: Route | null, label: string) {
  if (route?.color && /^#[0-9A-F]{6}$/i.test(route.color) && !isNearWhite(route.color)) return route.color.toUpperCase()
  const key = (route?.label ?? label).trim().toLowerCase()
  return LINE_COLORS[key] ?? FALLBACKS[hash(route?.id ?? label) % FALLBACKS.length]
}

/** True when a route has a usable line color (its GTFS color or a known brand color), not a gray fallback. */
export function hasLineColor(route: Route | null, label: string) {
  if (route?.color && /^#[0-9A-F]{6}$/i.test(route.color)) {
    // Near-black and near-white colors (Everett Transit's black) vanish on one of the two map themes.
    const [r, g, b] = hexToRgb(route.color)
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    return luminance > 0.08 && luminance < 0.92
  }
  return (route?.label ?? label).trim().toLowerCase() in LINE_COLORS
}

/** Weighted mix of colors, used to tint a stop served by several routes. */
export function blendColors(colors: Array<{ color: string; weight: number }>) {
  const total = colors.reduce((sum, item) => sum + item.weight, 0) || 1
  const mixed = [0, 0, 0]
  for (const { color, weight } of colors) {
    const rgb = hexToRgb(color)
    for (let i = 0; i < 3; i += 1) mixed[i] += rgb[i] * (weight / total)
  }
  return `#${mixed.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

export function readableTextOn(hex: string) {
  const [r, g, b] = hexToRgb(hex)
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? '#111827' : '#FFFFFF'
}

/** Distinct, evenly spaced colors for chart series such as years. */
export function seriesColor(index: number, dark: boolean) {
  const hue = (174 + index * 137.508) % 360
  return `hsl(${hue.toFixed(0)} 62% ${dark ? 64 : 42}%)`
}

function isNearWhite(hex: string) {
  const [r, g, b] = hexToRgb(hex)
  return r > 235 && g > 235 && b > 235
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  return [0, 2, 4].map((offset) => Number.parseInt(clean.slice(offset, offset + 2), 16)) as [number, number, number]
}

function hash(value: string) {
  let h = 0
  for (let i = 0; i < value.length; i += 1) h = (h * 31 + value.charCodeAt(i)) | 0
  return Math.abs(h)
}
