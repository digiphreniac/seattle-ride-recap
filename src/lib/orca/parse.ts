import { normalizeSearchText, parseOrcaLocation } from './location'

export type ActivityKind = 'boarding' | 'transfer' | 'load' | 'other'

export type OrcaEvent = {
  id: string
  sourceFile: string
  /** Local calendar date, `YYYY-MM-DD`. */
  dateKey: string
  /** Local time in epoch ms. */
  timestamp: number
  timeLabel: string
  rawLocation: string
  lineLabel: string
  stopLabel: string
  stopQuery: string
  agency: string
  activity: string
  amount: number | null
  balance: number | null
  kind: ActivityKind
  /**
   * Money given back by a later tap-off on this ride (Link before its flat fare, Sounder): ORCA charges
   * the longest trip when you tap on and refunds the difference when you tap off. 0 otherwise.
   */
  refund: number
  /** Whether the row names a stop, only a route, or no place at all. */
  locationKind: 'stop' | 'route' | 'none'
}

export class OrcaCsvError extends Error {}

const REQUIRED_COLUMNS = ['Date', 'Time', 'Location', 'Activity'] as const

/** Parse an ORCA "card activity" CSV export into events. Throws OrcaCsvError for files that aren't ORCA exports. */
export function parseOrcaCsv(text: string, sourceFile: string): OrcaEvent[] {
  const rows = parseCsvRows(text)
  const [header, ...dataRows] = rows
  if (!header) throw new OrcaCsvError('This file is empty.')

  const columns = new Map(header.map((value, index) => [value.trim(), index]))
  const missing = REQUIRED_COLUMNS.filter((column) => !columns.has(column))
  if (missing.length) {
    throw new OrcaCsvError("This doesn't look like an ORCA activity file. Download it from myORCA under Card activity → Export.")
  }

  const at = (fields: string[], key: string) => {
    const index = columns.get(key)
    return index == null ? '' : (fields[index] ?? '').trim()
  }

  const events: OrcaEvent[] = []
  dataRows.forEach((fields, index) => {
    const event = toEvent(
      {
        date: at(fields, 'Date'),
        time: at(fields, 'Time'),
        location: at(fields, 'Location'),
        agency: at(fields, 'Agency'),
        activity: at(fields, 'Activity'),
        amount: at(fields, '+/-'),
        balance: at(fields, 'Balance'),
      },
      index,
      sourceFile,
    )
    if (event) events.push(event)
  })
  creditTapOffs(events)
  return events
}

/** Tap-offs this long after a tap-on count toward it (a long Sounder ride is under two hours). */
const TAP_OFF_WINDOW_MS = 3 * 60 * 60 * 1000

/** Credit each tap-off refund to the ride it ends: the latest earlier tap-on with the same agency. */
function creditTapOffs(events: OrcaEvent[]) {
  const byTime = [...events].sort((a, b) => a.timestamp - b.timestamp)
  byTime.forEach((event, i) => {
    if (!isTapOff(event.activity) || !event.amount || event.amount <= 0) return
    for (let j = i - 1; j >= 0; j -= 1) {
      const ride = byTime[j]
      if (event.timestamp - ride.timestamp > TAP_OFF_WINDOW_MS) break
      if ((ride.kind === 'boarding' || ride.kind === 'transfer') && ride.agency === event.agency) {
        ride.refund += event.amount
        break
      }
    }
  })
}

const isTapOff = (activity: string) => activity.toLowerCase().startsWith('tap off')

type Row = {
  date: string
  time: string
  location: string
  agency: string
  activity: string
  amount: string
  balance: string
}

function toEvent(row: Row, index: number, sourceFile: string): OrcaEvent | null {
  const date = parseDate(row.date)
  const time = parseTime(row.time)
  if (!date || !time) return null

  const local = new Date(date.year, date.month - 1, date.day, time.hours, time.minutes)
  const activity = row.activity
  const lowerActivity = activity.toLowerCase()
  const amount = parseMoney(row.amount)
  const normalizedLocation = normalizeSearchText(row.location)
  const isLoad =
    // A tap-off refund is part of a ride's fare, not money added (see creditTapOffs).
    !isTapOff(activity) &&
    // "Balance transfer" moves money between cards; it isn't a transfer ride.
    (lowerActivity.includes('balance transfer') ||
      lowerActivity.includes('money loaded') ||
      // Buying a pass or a card: "Pass loaded on card, PugetPass $3.00", "Pass autoload, …", "Card sale, …".
      lowerActivity.includes('pass loaded') ||
      lowerActivity.includes('pass autoload') ||
      lowerActivity.includes('card sale') ||
      lowerActivity.includes('autoload') ||
      lowerActivity.includes('retail') ||
      lowerActivity.includes('purchase') ||
      normalizedLocation.includes('autoload') ||
      normalizedLocation.includes('retail') ||
      (amount != null && amount > 0 && !lowerActivity.includes('boarding') && !lowerActivity.includes('transfer')))
  const kind: ActivityKind = isLoad ? 'load' : lowerActivity.includes('transfer') ? 'transfer' : lowerActivity.includes('boarding') ? 'boarding' : 'other'
  const location = parseOrcaLocation(row.location)
  const dateKey = `${date.year}-${pad2(date.month)}-${pad2(date.day)}`

  return {
    id: `${sourceFile}::${dateKey}-${pad2(time.hours)}:${pad2(time.minutes)}-${index}`,
    sourceFile,
    dateKey,
    timestamp: local.getTime(),
    timeLabel: row.time,
    rawLocation: row.location,
    lineLabel: location.lineLabel,
    stopLabel: location.stopLabel,
    stopQuery: location.stopQuery,
    agency: row.agency,
    activity,
    amount,
    balance: parseMoney(row.balance),
    kind,
    refund: 0,
    locationKind: isLoad || location.noStopRecorded ? 'none' : location.stopQuery ? 'stop' : location.lineLabel ? 'route' : 'none',
  }
}

/** ORCA export filenames look like `Card-Activity-<card number>.csv`. */
export function cardNumberFromFileName(fileName: string): string | null {
  return fileName.match(/Activity-(\d+)(?:\s*\(\d+\))?\.csv$/i)?.[1] ?? null
}

export function formatCardNumber(value: string) {
  const digits = value.replace(/\D/g, '')
  if (digits.length !== 19) return value
  return digits.replace(/^(\d{4})(\d{4})(\d{4})(\d{4})(\d{3})$/, '$1 $2 $3 $4 $5')
}

/** Minimal RFC 4180 parser: quoted fields, escaped quotes, CRLF, BOM. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text

  const endRow = () => {
    row.push(field)
    if (row.some((value) => value.trim())) rows.push(row)
    row = []
    field = ''
  }

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    if (inQuotes) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"'
        i += 1
      } else if (char === '"') {
        inQuotes = false
      } else {
        field += char
      }
    } else if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      endRow()
    } else if (char !== '\r') {
      field += char
    }
  }
  endRow()
  return rows
}

function parseDate(value: string) {
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  return match ? { month: Number(match[1]), day: Number(match[2]), year: Number(match[3]) } : null
}

function parseTime(value: string) {
  const match = value.match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/i)
  if (!match) return null
  let hours = Number(match[1]) % 12
  if (match[3].toLowerCase() === 'pm') hours += 12
  return { hours, minutes: Number(match[2]) }
}

function parseMoney(value: string) {
  const cleaned = value.replace(/[^0-9.-]/g, '')
  if (!cleaned) return null
  const amount = Number(cleaned)
  return Number.isNaN(amount) ? null : amount
}

function pad2(value: number) {
  return String(value).padStart(2, '0')
}
