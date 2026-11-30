// The fare engine and CSV writer behind the sample export (scripts/build-sample-data.mjs).
// Trips are lists of taps; this turns them into ORCA "card activity" rows the way the real system
// does: transfer credit for 2 hours, Link distance fares with tap-off refunds until 2024-08-30,
// PugetPass months, E-purse autoload, and stops ORCA sometimes doesn't record. Row formats follow
// real exports.

// ---- Random numbers (seeded, so the file is reproducible) ----

let seed = 0x5eed2023
export function random() {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
export const chance = (p) => random() < p
export const pick = (list) => list[Math.floor(random() * list.length)]
export const between = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1))
export function minutes(text) {
  const [h, m] = text.split(':').map(Number)
  return h * 60 + m
}
/** A time in minutes inside [from, to] ("7:40", "8:25"; "24:30" is 12:30am the next morning), with occasional outliers. */
export function timeIn(from, to, outlier = 0.08) {
  let t = between(minutes(from), minutes(to))
  if (chance(outlier)) t += pick([-1, 1]) * between(20, 40)
  return t
}

// ---- Calendar ----

export const dayKey = (date) => date.toISOString().slice(0, 10)
export const parseDay = (key) => new Date(`${key}T12:00:00Z`)
export const weekday = (key) => parseDay(key).getUTCDay() // 0 = Sunday
export function addDays(key, n) {
  const date = parseDay(key)
  date.setUTCDate(date.getUTCDate() + n)
  return dayKey(date)
}
export function* days(from, to) {
  for (let key = from; key <= to; key = addDays(key, 1)) yield key
}
export const inRange = (key, from, to) => key >= from && (!to || key <= to)
/** Minutes since the epoch at the start of a day (wall-clock times; UTC keeps DST out of it). */
const dayStart = (key) => Date.parse(`${key}T00:00:00Z`) / 60000

// ---- Link ----

const FLAT_LINK = '2024-08-30'
const SYMPHONY = '2024-08-30'

/** Approximate track miles along each Link line, for the distance fares before FLAT_LINK. */
const LINK_MILES = {
  Northgate: 0, Roosevelt: 1.3, 'U District': 2.0, 'Univ of Washington': 3.4, 'Capitol Hill': 4.6, Westlake: 5.9,
  Symphony: 6.4, 'Pioneer Square': 6.9, 'Intl Dist/Chinatown': 7.3, Stadium: 7.8, SODO: 8.6, 'Beacon Hill': 10.0,
  'Mount Baker': 10.9, 'Columbia City': 12.4, Othello: 14.0, 'Rainier Beach': 15.6, "Tukwila Int'l Blvd": 19.3,
  'SeaTac/Airport': 21.7, 'Angle Lake': 23.3,
}
const EAST_MILES = {
  'South Bellevue': 0, 'East Main': 1.2, 'Bellevue Downtown': 1.8, Wilburton: 2.6, 'Spring District': 3.4, BelRed: 4.4,
  'Overlake Village': 5.6, 'Redmond Technology': 6.6, 'Marymoor Village': 9.4, 'Downtown Redmond': 10.0,
}
/** Stations ORCA names without "Station" (stations opened since 2024 and the Eastside, per real exports). */
const BARE = new Set([...Object.keys(EAST_MILES), 'Judkins Park', 'Mercer Island', 'Lynnwood City Center', 'Mountlake Terrace',
  'Shoreline North/185th', 'Shoreline South/148th', 'Federal Way Downtown', 'Star Lake', 'Kent Des Moines'])
const EAST = new Set(Object.keys(EAST_MILES))

export function linkStopName(station, day) {
  const name = station === 'Symphony' && day < SYMPHONY ? 'University St' : station
  return BARE.has(name) ? name : `${name} Station`
}
export function linkLineLabel(station, day) {
  if (EAST.has(station)) return 'East Link'
  // Real exports: before the flat fare both labels appear; after it, "Link Light Rail".
  if (day < FLAT_LINK) return chance(0.6) ? '1-Line Northgate - Angle Lake' : 'Link Light Rail'
  return 'Link Light Rail'
}
function linkFare(from, to) {
  const table = from in LINK_MILES && to in LINK_MILES ? LINK_MILES : EAST_MILES
  const miles = Math.abs((table[from] ?? 0) - (table[to] ?? 0))
  return Math.min(3.5, Math.round((2.25 + 0.05 * miles) * 4) / 4)
}
const rideMinutes = (from, to) => {
  const table = from in LINK_MILES && to in LINK_MILES ? LINK_MILES : EAST_MILES
  return Math.max(4, Math.round(Math.abs((table[from] ?? 0) - (table[to] ?? 0)) * 2.2) + 2)
}

// ---- Routes ----

export const fares = {
  KCM: (day) => (day < '2025-09-01' ? 2.75 : 3.0),
  STX: (day) => (day < '2025-03-01' ? 3.25 : 3.0),
  STREETCAR: (day) => (day < '2025-09-01' ? 2.25 : 3.0),
}
/**
 * Every route the sample uses, keyed by short name. Spec fields: agency, label (the ORCA "Line:" text),
 * fare(day), fleet [lo, hi] (bus numbers), rapid (RapidRide: platform readers), device (readers on
 * the vehicle or platform, e.g. streetcar), noStop (ST Express: ORCA records no stop), noTransfer(day),
 * noPass (WSF).
 */
export const ROUTES = { link: { agency: 'Sound Transit', mode: 'link' } }
export function route(key, spec) {
  ROUTES[key] = { agency: 'King County Metro', fare: fares.KCM, fleet: [7000, 7299], ...spec }
}

// ---- Taps ----

const taps = []
const extra = [] // non-ride rows (pass loads)

/** A tap: { day, at (minutes; may pass midnight), route, stop, ...options }. */
export function tap(day, at, routeKey, stop, options = {}) {
  if (!ROUTES[routeKey]) throw new Error(`Unknown route ${routeKey} (${day})`)
  taps.push({ day, at, route: routeKey, stop, ...options })
}
/** A Link ride; `to` matters for the distance fare and tap-off before 2024-08-30. */
export function link(day, at, from, to, options = {}) {
  tap(day, at, 'link', from, { to, ...options })
}
export function row(day, at, fields) {
  extra.push({ day, at, ...fields })
}

// ---- Turning taps into rows ----

const money = (n) => `${n < 0 ? '-' : n > 0 ? '+' : ''}$${Math.abs(n).toFixed(2)}`
const cents = (n) => Math.round(n * 100) / 100
const vehicles = new Map()
function vehicleFor(spec, key, day, same) {
  const known = vehicles.get(key)
  if (same && known && known.day === day) return known.n // a double tap: still on the same bus
  const n = between(spec.fleet[0], spec.fleet[1])
  vehicles.set(key, { day, n })
  return n
}
const devices = new Map()
function deviceFor(place, range = [31000, 39999]) {
  if (!devices.has(place)) devices.set(place, between(range[0], range[1]))
  return devices.get(place)
}

/**
 * Run every tap through the fare system in time order and return the rows, newest first.
 * card: { openingBalance, autoload(day) → { below, amount } | null, pass(day) → { value, until } | null }
 */
export function build(card) {
  const ordered = taps.map((t, i) => ({ ...t, i })).sort((a, b) => dayStart(a.day) + a.at - (dayStart(b.day) + b.at) || a.i - b.i)
  const rows = []
  let balance = card.openingBalance
  let window = null // { start, credit }
  let pendingAutoload = null
  const absolute = (t) => dayStart(t.day) + t.at
  const add = (when, fields) => rows.push({ when, seq: rows.length, ...fields })
  const landAutoload = () => {
    balance = cents(balance + pendingAutoload.amount)
    add(pendingAutoload.when, { location: 'Autoload', agency: 'Regional', activity: 'E-purse autoload', amount: pendingAutoload.amount, balance })
    pendingAutoload = null
  }

  for (const t of ordered) {
    const spec = ROUTES[t.route]
    const day = t.day
    const now = absolute(t)
    if (pendingAutoload && now >= pendingAutoload.when) landAutoload()

    const isLink = spec.mode === 'link'
    const fare = isLink ? (day < FLAT_LINK ? linkFare(t.stop, t.to) : 3.0) : spec.fare(day)
    const inWindow = window && now - window.start <= 120 && !spec.noTransfer?.(day) && !t.fresh
    const credit = inWindow ? window.credit : 0
    const pass = spec.noPass ? null : card.pass(day)
    const atTapOn = isLink && day < FLAT_LINK ? 3.5 : fare
    const cover = Math.max(credit, pass?.value ?? 0)
    const charge = Math.max(0, cents(atTapOn - cover))

    // Where, and on what.
    let location
    let number
    if (isLink) {
      location = `Line: ${linkLineLabel(t.stop, day)}, Stop: ${linkStopName(t.stop, day)}`
      number = `Device number: ${deviceFor(`link:${t.stop}`)}`
    } else {
      const r = random()
      const bus = !spec.device && !spec.noStop && spec.agency === 'King County Metro'
      if (spec.noStop || !t.stop) location = `Line: ${spec.label}`
      else if (bus && !spec.rapid && !t.keepStop && r < 0.05) location = 'Line: KCM Bus'
      else if (bus && !t.keepStop && r < 0.08) location = `Line: ${spec.label}`
      else location = `Line: ${spec.label}, Stop: ${t.stop}`
      // RapidRide stations have ORCA readers on the platform; about 1 boarding in 4 uses one.
      const offboard = spec.rapid && t.stop && chance(0.25)
      number = spec.device || offboard
        ? `Device number: ${deviceFor(`${t.route}:${t.stop}`, spec.rapid ? [1000, 9999] : [90000, 99999])}`
        : `Bus number: ${vehicleFor(spec, t.route, day, t.sameBus)}`
    }

    if (t.declined) {
      // The reader refuses the card; she adds value in the app a few minutes later.
      add(now, { location, agency: spec.agency, activity: `Transfer, ${number}, Transaction declined (101)`, amount: 0, balance })
      balance = cents(balance + t.declined)
      add(now + 3, { location: 'Customer Mobile App', agency: 'Regional', activity: 'Money loaded on card', amount: t.declined, balance })
      continue
    }
    if (balance < charge) {
      // Never let the sample go negative (a real card would decline): add value in the app first.
      balance = cents(balance + 40)
      add(now - 2, { location: 'Customer Mobile App', agency: 'Regional', activity: 'Money loaded on card', amount: 40, balance })
    }

    let activity
    if (pass && charge === 0) activity = `Boarding, PugetPass $${pass.value.toFixed(2)}, Pass valid until ${pass.until}\n${number}`
    else if (inWindow) activity = `Transfer, ${number}`
    else activity = `Boarding, E-purse, ${number}`

    balance = cents(balance - charge)
    add(now, { location, agency: spec.agency, activity, amount: -charge, balance })
    if (inWindow) window.credit = Math.max(window.credit, fare)
    else window = { start: now, credit: fare }

    // Tap off (Link before the flat fare): refund the over-charge. Sometimes forgotten.
    if (isLink && day < FLAT_LINK && t.to && !t.missTapOff) {
      const owed = Math.max(0, cents(fare - cover))
      const refund = cents(charge - owed)
      balance = cents(balance + refund)
      add(now + rideMinutes(t.stop, t.to), {
        location: `Line: ${linkLineLabel(t.to, day)}, Stop: ${linkStopName(t.to, day)}`,
        agency: spec.agency,
        activity: `Tap off, E-purse, Device number: ${deviceFor(`link:${t.to}`)}`,
        amount: refund,
        balance,
      })
    }

    // Autoload when the balance drops below the threshold; it lands a little later.
    const rule = card.autoload(day)
    if (rule && balance < rule.below && !pendingAutoload) pendingAutoload = { when: now + between(2, 40), amount: rule.amount }
  }
  if (pendingAutoload) landAutoload()

  for (const e of extra) rows.push({ when: dayStart(e.day) + e.at, seq: rows.length, balance: null, ...e })
  rows.sort((a, b) => a.when - b.when || a.seq - b.seq)
  // Rows added out of band (pass purchases) show the balance at that moment.
  let running = card.openingBalance
  for (const r of rows) {
    if (r.balance == null) r.balance = running
    running = r.balance
  }
  return rows.reverse()
}

export function toCsv(rows) {
  const quote = (s) => `"${String(s).replaceAll('"', '""')}"`
  const lines = ['"Date","Time","Location","Agency","Activity","+/-","Balance"']
  for (const r of rows) {
    const date = new Date(r.when * 60000)
    const minute = r.when % 1440
    const h24 = Math.floor(minute / 60)
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12
    const time = `${h12}:${String(minute % 60).padStart(2, '0')}${h24 < 12 ? 'am' : 'pm'}`
    const dateText = `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()}`
    lines.push([dateText, time, r.location, r.agency, r.activity, money(r.amount), `$${r.balance.toFixed(2)}`].map(quote).join(','))
  }
  return `${lines.join('\n')}\n`
}

/** Counts for a quick sanity check. */
export function summary(rows) {
  const rides = rows.filter((r) => /^(Boarding|Transfer)/.test(r.activity) && !r.activity.includes('declined'))
  const byYear = {}
  for (const r of rides) {
    const y = new Date(r.when * 60000).getUTCFullYear()
    byYear[y] = (byYear[y] ?? 0) + 1
  }
  return { rows: rows.length, rides: rides.length, byYear }
}
