const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const currencyRound = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

export const formatNumber = (value: number) => (Number.isFinite(value) ? (Math.abs(value) >= 100 ? integer : number).format(value) : '—')
export const formatCurrency = (value: number) => (Number.isFinite(value) ? currency.format(value) : '—')
export const formatCurrencyRound = (value: number) => (Number.isFinite(value) ? currencyRound.format(value) : '—')
export const formatPercent = (value: number) => (Number.isFinite(value) ? `${Math.round(value * 100)}%` : '—')
export const plural = (count: number, one: string, many = `${one}s`) => `${formatNumber(count)} ${count === 1 ? one : many}`

const DATE_STYLES: Record<'short' | 'medium' | 'weekday', Intl.DateTimeFormatOptions> = {
  short: { month: 'short', day: 'numeric' },
  medium: { month: 'short', day: 'numeric', year: 'numeric' },
  weekday: { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' },
}

export function formatDateKey(key: string, style: 'short' | 'medium' | 'weekday' = 'medium') {
  if (!key) return ''
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-US', DATE_STYLES[style])
}

/** Axis label for a date: "Mar 4" within one year, "Mar 2025" when the range spans years. */
export function formatAxisDate(key: string, multiYear: boolean) {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-US', multiYear ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' })
}

export function formatMonthKey(key: string) {
  const [year, month] = key.split('-').map(Number)
  return new Date(year, month - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}

export function formatDateTime(timestamp: number) {
  return new Date(timestamp).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function formatHour(hour: number) {
  const suffix = hour < 12 ? 'am' : 'pm'
  return `${hour % 12 || 12}${suffix}`
}
