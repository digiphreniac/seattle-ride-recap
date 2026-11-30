// Builds public/sample-activity.csv, the "Try it with sample data" file: three years (2023-12-01 →
// 2026-11-20) of one fictional rider's ORCA card. Maya lives on Capitol Hill, then in Greenwood, then in
// downtown Bellevue; she works downtown on 5th Ave at Union St and goes out most weekends. The routine,
// one-off events and rules come from a written rider profile (reviewed for realism); every route is in
// the current GTFS data, and real openings, closures, fare changes and events fall on their real dates.
//
//   node scripts/build-sample-data.mjs
//
// The output is seeded, so it only changes when this script does.
import { readFileSync, writeFileSync } from 'node:fs'
import * as E from './sample/engine.mjs'

const { tap, link, row, random, chance, pick, between, timeIn, minutes: M, weekday, addDays, inRange, route, fares } = E
const root = new URL('..', import.meta.url).pathname
const START = '2023-12-01'
const END = '2026-11-20'

// ---- Routes, with labels as ORCA prints them (from the GTFS data where it matches real exports) ----

const transit = JSON.parse(readFileSync(`${root}public/data/transit.json`, 'utf8'))
const gtfs = (agency, short) => {
  const found = transit.routes.find((r) => r.agency === agency && r.short === short)
  if (!found) throw new Error(`No ${agency} route ${short} in transit.json`)
  return found
}
const kcm = (short, extra = {}) => route(short, { label: `${short} ${gtfs('kcm', short).long}`, ...extra })
for (const short of ['5', '8', '11', '33', '40', '45', '49', '61', '124', '153', '240', '250']) kcm(short)
route('40', { label: '40 Northgte-Ballard-Fremont-Westlake-Downtown Seattle' }) // ORCA's own spelling
for (const letter of ['B', 'D', 'E', 'G', 'H']) {
  const r = gtfs('kcm', `${letter} Line`)
  route(letter, { label: `${letter} Line ${r.long}`, rapid: true, fleet: [6000, 6299] })
}
route('FHS', { label: 'First Hill Streetcar Streetcar: Pioneer Square - Capitol Hill', fare: fares.STREETCAR, device: true })
route('SLU', { label: 'South Lake Union Streetcar Streetcar: Fairview/Aloha - Westlake/McGraw', fare: fares.STREETCAR, device: true })
route('MONO', { label: 'Seattle Monorail Seattle Monorail', fare: (d) => (d < '2025-01-01' ? 3.5 : 4.0), device: true, noTransfer: (d) => d >= '2026-01-01' })
route('973', { label: '973 Water Taxi: West Seattle - Downtown Seattle', fare: (d) => (d < '2025-09-01' ? 5.0 : 5.25), device: true })
// ST Express rows carry no stop. Labels as real exports print them (512, 594, 545, 542); else the GTFS name.
const ST_EXPRESS = { 512: 'Everett - Lynnwood', 594: 'Lakewood - Seattle', 545: 'Redmond - Seattle', 542: 'Redmond - University District', 522: gtfs('kcm', '522').long, 556: gtfs('kcm', '556').long }
for (const [short, label] of Object.entries(ST_EXPRESS)) route(short, { agency: 'Sound Transit', label, fare: fares.STX, noStop: true, fleet: [9200, 9599] })
route('CT130', { agency: 'Community Transit', label: `130 ${gtfs('ct', '130').long}`, fare: () => 2.5, fleet: [21000, 21199] })
route('WSF', { agency: 'Washington State Ferries', label: 'Seattle - Bainbridge Island', fare: (d) => (d < '2024-10-01' ? 9.85 : 10.25), device: true, noTransfer: () => true, noPass: true })

// ---- Calendar ----

const phase = (day) => (day <= '2025-01-31' ? 1 : day <= '2026-04-10' ? 2 : 3)
const month = (day) => Number(day.slice(5, 7))
const summer = (day) => month(day) >= 6 && month(day) <= 9
const rainy = (day) => month(day) >= 10 || month(day) <= 4
const late = (day) => month(day) >= 11 || month(day) <= 2 // darker months: home earlier

function nthWeekday(year, mon, dow, n) {
  // n-th (1-based) weekday `dow` of the month; n = -1 for the last.
  if (n > 0) {
    let d = `${year}-${String(mon).padStart(2, '0')}-01`
    while (weekday(d) !== dow) d = addDays(d, 1)
    return addDays(d, 7 * (n - 1))
  }
  let d = addDays(`${year}-${String(mon + 1).padStart(2, '0')}-01`.replace('-13-', '-12-'), -1)
  if (mon === 12) d = `${year}-12-31`
  while (weekday(d) !== dow) d = addDays(d, -1)
  return d
}
const HOLIDAYS = new Set()
for (const y of [2023, 2024, 2025, 2026]) {
  for (const md of ['01-01', '06-19', '07-04', '12-24', '12-25']) HOLIDAYS.add(`${y}-${md}`)
  HOLIDAYS.add(nthWeekday(y, 1, 1, 3)) // MLK
  HOLIDAYS.add(nthWeekday(y, 2, 1, 3)) // Presidents
  HOLIDAYS.add(nthWeekday(y, 5, 1, -1)) // Memorial
  HOLIDAYS.add(nthWeekday(y, 9, 1, 1)) // Labor
  const thanks = nthWeekday(y, 11, 4, 4)
  HOLIDAYS.add(thanks)
  HOLIDAYS.add(addDays(thanks, 1))
}
for (const [a, b] of [['2024-12-24', '2025-01-01'], ['2025-12-24', '2026-01-01']]) for (const d of E.days(a, b)) HOLIDAYS.add(d)

/** Days with no rides at all: away, sick, moving. */
const AWAY = new Set()
const away = (a, b = a) => { for (const d of E.days(a, b)) AWAY.add(d) }
away('2023-12-22', '2023-12-29') // holidays away (out 12-21, back 12-30)
away('2024-07-14', '2024-07-20') // summer vacation
away('2024-09-25') // San Francisco work trip (E12)
away('2024-11-28', '2024-11-30') // Thanksgiving away
away('2024-12-24', '2024-12-27') // holidays away
away('2025-01-21', '2025-01-23') // flu
away('2025-02-01') // moving day
away('2025-03-05') // conference (E21)
away('2025-06-15', '2025-06-21') // vacation
away('2025-12-24', '2025-12-27') // holidays away
away('2026-04-11') // moving day
away('2026-04-18') // spring trip
away('2026-09-13', '2026-09-19') // vacation
// Arctic blast: remote, with a couple of short local rides (below).
away('2024-01-12', '2024-01-19')

/** Days a one-off or a trip replaces the normal routine. */
const SPECIAL = new Map() // day → { commute: boolean, optional: boolean }
const special = (day, opts = {}) => SPECIAL.set(day, { commute: false, optional: false, ...opts })
/** No-office days that still allow evening plans. */
const REMOTE = new Set()
const remote = (a, b = a) => { for (const d of E.days(a, b)) REMOTE.add(d) }

// Sick days: 5 a year on random weekdays.
for (const y of [2024, 2025, 2026]) for (let i = 0; i < 5; i++) {
  const d = addDays(`${y}-01-01`, between(10, y === 2026 ? 310 : 350))
  if (weekday(d) >= 1 && weekday(d) <= 5) AWAY.add(d)
}
// A snow day or two each winter.
for (const d of ['2024-02-26', '2025-02-04', '2025-12-02', '2026-01-21']) remote(d)

/** How busy each week is: quiet (0.6), normal (1) or busy (1.4). */
const weekScale = new Map()
const scaleOf = (day) => {
  const monday = addDays(day, -((weekday(day) + 6) % 7))
  if (!weekScale.has(monday)) weekScale.set(monday, pick([0.6, 1, 1, 1.4]))
  let s = weekScale.get(monday)
  const md = day.slice(5)
  if (md >= '12-18' || md <= '01-02') s *= 0.4 // late December
  return s
}

// ---- Helpers for trips ----

const T = (text) => M(text)
/** Walk home instead of riding (short, dry trips). */
const walks = (day) => chance(summer(day) ? 0.3 : 0.1)
/** Rideshare or a lift home after a night out. */
const noRideHome = () => chance(0.08)
/** The time a night out ends: earlier in the darker months. */
const nightEnd = (day, from, to) => timeIn(from, to, 0.05) - (late(day) ? 30 : 0)

// ---- Phase 1: Capitol Hill (Dec 2023 – Jan 2025) ----

function commuteP1(day) {
  const dow = weekday(day)
  const summerMonday = dow === 1 && day >= '2024-06-01' && day <= '2024-08-31'
  if (dow < 1 || dow > 4 || summerMonday) return
  link(day, timeIn('8:10', '8:50'), 'Capitol Hill', 'Symphony', { missTapOff: day === '2024-02-07' || day === '2024-06-12' })
  const r = random()
  if (r < 0.65) link(day, timeIn('17:00', '17:45'), 'Symphony', 'Capitol Hill')
  else if (r < 0.8) link(day, timeIn('18:00', '19:30'), 'Westlake', 'Capitol Hill')
  else if (r < 0.9 && !rainy(day)) {
    /* walks home up Pike/Pine */
  } else if (r < 0.9) link(day, timeIn('17:00', '17:45'), 'Symphony', 'Capitol Hill')
  else tap(day, timeIn('17:05', '17:50'), '49', 'Pine St & 5th Ave')
}

const P1 = [
  {
    // Ballard night: Link + D Line, D Line + Link home.
    days: [5, 6], perMonth: (d) => (summer(d) ? 2 : 1), slot: 'night',
    run(day) {
      const out = timeIn('19:00', '20:30')
      link(day, out, 'Capitol Hill', 'Westlake')
      tap(day, out + between(12, 20), 'D', '3rd Ave & Pike St')
      if (noRideHome()) return
      const back = nightEnd(day, '23:30', '24:45')
      tap(day, back, 'D', '15th Ave NW & NW Market St')
      if (back + 25 < T('25:05')) link(day, back + between(22, 30), 'Westlake', 'Capitol Hill')
    },
  },
  {
    // Fremont night: Link + 40.
    days: [5, 6], perMonth: () => 1, slot: 'night',
    run(day) {
      const out = timeIn('19:00', '21:00')
      link(day, out, 'Capitol Hill', 'Westlake')
      tap(day, out + between(12, 22), '40', '3rd Ave & Pine St')
      if (noRideHome()) return
      const back = nightEnd(day, '22:30', '24:15')
      tap(day, back, '40', 'Fremont Ave N & N 34th St')
      link(day, back + between(20, 28), 'Westlake', 'Capitol Hill')
    },
  },
  {
    // Belltown / downtown.
    days: [5, 6], perMonth: () => 1, slot: 'night',
    run(day) {
      link(day, timeIn('20:00', '21:00'), 'Capitol Hill', 'Westlake')
      if (!noRideHome()) link(day, nightEnd(day, '23:00', '24:45'), 'Westlake', 'Capitol Hill')
    },
  },
  {
    // Dim sum in Chinatown-ID: First Hill Streetcar out, streetcar or Link back.
    days: [0], perMonth: () => 1, slot: 'day', short: true,
    run(day) {
      const out = timeIn('10:30', '12:30')
      tap(day, out, 'FHS', 'Broadway - E Howell St')
      const back = out + between(110, 170)
      if (chance(0.5)) tap(day, back, 'FHS', '7th & Jackson')
      else link(day, back, 'Intl Dist/Chinatown', 'Capitol Hill')
    },
  },
  {
    // Bulk groceries in the U District.
    days: [0], perMonth: () => 1, slot: 'day', short: true,
    run(day) {
      const out = timeIn('13:00', '16:00')
      link(day, out, 'Capitol Hill', 'U District')
      link(day, out + between(60, 100), 'U District', 'Capitol Hill')
    },
  },
  {
    // Visit Sam in Greenwood for the weekend: Link + 45 out Fri/Sat, 45 + Link back Sunday.
    days: [5, 6], perMonth: () => 2, slot: 'night',
    run(day) {
      const out = weekday(day) === 5 ? timeIn('18:30', '20:00') : timeIn('12:00', '15:00')
      link(day, out, 'Capitol Hill', 'Roosevelt')
      tap(day, out + between(12, 18), '45', 'Roosevelt Station - Bay 2')
      const sunday = addDays(day, weekday(day) === 5 ? 2 : 1)
      if (AWAY.has(sunday) || chance(0.1)) return // Sam drives her home
      const back = timeIn('16:00', '20:00')
      tap(sunday, back, '45', 'N 85th St & Greenwood Ave N')
      link(sunday, back + between(14, 20), 'Roosevelt', 'Capitol Hill')
      SPECIAL.set(sunday, { commute: true, optional: false })
    },
  },
  {
    // Weeknight at Sam's, straight from the office (replaces the PM ride).
    days: [2, 3], perMonth: () => 1, slot: 'evening', replacesPm: true,
    run(day) {
      const out = timeIn('17:15', '18:00')
      link(day, out, 'Symphony', 'Roosevelt')
      tap(day, out + between(16, 22), '45', 'Roosevelt Station - Bay 2')
      const back = timeIn('21:30', '23:00')
      tap(day, back, '45', 'N 85th St & Greenwood Ave N')
      link(day, back + between(14, 20), 'Roosevelt', 'Capitol Hill')
    },
  },
  {
    // Climbing gym in Fremont, Apr–Oct 2024, after work (replaces the PM ride).
    days: [2, 4], perMonth: (d) => (inRange(d, '2024-04-01', '2024-10-31') ? 4 : 0), slot: 'evening', replacesPm: true,
    run(day) {
      tap(day, timeIn('17:30', '18:15'), '40', '3rd Ave & Pine St')
      const back = timeIn('19:45', '20:45')
      tap(day, back, '40', 'Fremont Ave N & N 34th St')
      link(day, back + between(20, 28), 'Westlake', 'Capitol Hill')
    },
  },
  {
    // Sister in the south end (Elin picks her up at Angle Lake).
    days: [0], perMonth: () => 0.5, slot: 'day',
    run(day) {
      link(day, timeIn('11:00', '12:00'), 'Capitol Hill', 'Angle Lake')
      link(day, timeIn('17:00', '19:00'), 'Angle Lake', 'Capitol Hill')
    },
  },
  {
    // Rainy-day downtown errands she'd otherwise walk to.
    days: [6, 0], perMonth: (d) => (rainy(d) ? 2 : 0), slot: 'day', short: true,
    run(day) {
      const out = timeIn('11:00', '15:00')
      tap(day, out, '49', 'Broadway & E Pine St')
      if (!walks(day)) tap(day, out + between(70, 140), '49', 'Pine St & 5th Ave')
    },
  },
  {
    // Eastside visit to Dev (from May 2024): Link + 545 + 2 Line starter.
    days: [6], perMonth: (d) => (d >= '2024-05-01' ? 0.7 : 0), slot: 'day',
    run(day) {
      const out = timeIn('14:00', '15:00')
      link(day, out, 'Capitol Hill', 'Westlake')
      tap(day, out + between(10, 18), '545', '4th Ave & Pike St')
      link(day, out + between(48, 60), 'Redmond Technology', 'Wilburton')
      if (chance(0.2)) return // Dev drives her home
      const back = timeIn('20:00', '22:00')
      link(day, back, 'Wilburton', 'Redmond Technology')
      tap(day, back + between(14, 22), '545', 'Sr 520 & NE 40th St')
      link(day, back + between(55, 70), 'Westlake', 'Capitol Hill')
    },
  },
  {
    // Lynnwood hot pot with college friends (from Nov 2024).
    days: [6], perMonth: (d) => (d >= '2024-11-01' ? 0.5 : 0), slot: 'night',
    run(day) {
      link(day, timeIn('17:00', '18:00'), 'Capitol Hill', 'Lynnwood City Center')
      link(day, timeIn('20:30', '22:00'), 'Lynnwood City Center', 'Capitol Hill')
    },
  },
  {
    // Sounders.
    days: [6], perMonth: (d) => ([3, 4, 5, 6, 7, 8, 9, 10].includes(month(d)) ? 0.25 : 0), slot: 'night',
    run(day) {
      const out = timeIn('17:30', '18:30')
      link(day, out, 'Capitol Hill', 'Stadium')
      link(day, out + between(200, 230), 'Stadium', 'Capitol Hill')
    },
  },
]

// ---- Phase 2: Greenwood (Feb 2025 – Apr 10 2026) ----

function commuteP2(day) {
  const dow = weekday(day)
  if (dow < 2 || dow > 4) return
  const combo = day >= '2025-04-01' && chance(0.22)
  const earlyGym = inRange(day, '2025-06-01', '2025-08-31') && (dow === 2 || dow === 4) && chance(0.45)
  if (earlyGym) tap(day, timeIn('6:10', '6:30', 0), 'E', 'Aurora Ave N & N 85th St')
  else if (combo) {
    const out = timeIn('7:40', '8:20')
    tap(day, out, '45', 'N 85th St & Greenwood Ave N')
    link(day, out + between(14, 20), 'Roosevelt', 'Symphony')
  } else if (chance(0.75)) tap(day, timeIn('7:55', '8:35'), '5', 'Greenwood Ave N & N 85th St')
  else tap(day, timeIn('7:50', '8:30'), 'E', 'Aurora Ave N & N 85th St')

  const quarterEnd = [3, 6, 9, 12].includes(month(day)) && Number(day.slice(8)) >= 24 && chance(0.6)
  if (quarterEnd) return tap(day, timeIn('19:45', '21:15', 0), 'E', '3rd Ave & Pike St')
  if (combo) {
    const back = timeIn('17:00', '17:50')
    link(day, back, 'Symphony', 'Roosevelt')
    tap(day, back + between(16, 22), '45', 'Roosevelt Station - Bay 2')
  } else if (chance(0.07)) tap(day, timeIn('18:30', '19:15'), 'E', '3rd Ave & Pike St') // working late
  else if (chance(0.7)) tap(day, timeIn('17:05', '17:50'), '5', '3rd Ave & Union St')
  else tap(day, timeIn('17:00', '18:00'), 'E', '3rd Ave & Pike St')
}

const P2 = [
  {
    // Fremont Fridays on the 5.
    days: [5], perMonth: () => 1.5, slot: 'night',
    run(day) {
      tap(day, timeIn('19:00', '20:30'), '5', 'Greenwood Ave N & N 85th St')
      if (!noRideHome()) tap(day, nightEnd(day, '22:30', '24:30'), '5', 'Fremont Ave N & N 39th St')
    },
  },
  {
    // Capitol Hill with old friends: 45 + Link out, Link + E Line (owl) back.
    days: [6], perMonth: (d) => (summer(d) ? 3 : 2), slot: 'night',
    run(day) {
      const out = timeIn('18:30', '20:00')
      tap(day, out, '45', 'N 85th St & Greenwood Ave N')
      link(day, out + between(14, 20), 'Roosevelt', 'Capitol Hill')
      if (noRideHome()) return
      const back = nightEnd(day, '23:30', '24:45')
      if (back < T('24:15') && chance(0.33)) {
        link(day, back, 'Capitol Hill', 'Roosevelt')
        tap(day, back + between(10, 16), '45', 'Roosevelt Station - Bay 2')
      } else {
        link(day, back, 'Capitol Hill', 'Westlake')
        tap(day, back + between(6, 14), 'E', '3rd Ave & Pike St')
      }
    },
  },
  {
    // Ballard: 45 + D Line.
    days: [6], perMonth: () => 1, slot: 'night',
    run(day) {
      const out = timeIn('17:00', '19:00')
      tap(day, out, '45', 'N 85th St & Greenwood Ave N')
      tap(day, out + between(10, 16), 'D', '15th Ave NW & NW 85th St')
      if (noRideHome()) return
      const back = nightEnd(day, '22:00', '23:30')
      tap(day, back, 'D', '15th Ave NW & NW Market St')
      tap(day, back + between(10, 16), '45', 'NW 85th St & 15th Ave NW')
    },
  },
  {
    // Northgate Target on the 61.
    days: [0], perMonth: () => 1, slot: 'day', short: true,
    run(day) {
      const out = timeIn('13:00', '15:00')
      tap(day, out, '61', 'N 85th St & Greenwood Ave N')
      tap(day, out + between(60, 120), '61', 'Northgate Station - Bay 4')
    },
  },
  {
    // Climbing gym near Fremont: Monday evenings and Sunday mornings.
    days: [1, 0], perMonth: (d) => (inRange(d, '2025-10-18', '2025-11-30') ? 0 : 4), slot: 'day', short: (d) => weekday(d) === 0,
    run(day) {
      const out = weekday(day) === 1 ? timeIn('18:00', '19:00') : timeIn('9:30', '10:30')
      tap(day, out, '5', 'Greenwood Ave N & N 85th St')
      if (!walks(day)) tap(day, out + between(100, 140), '5', 'Fremont Ave N & N 39th St')
    },
  },
  {
    // Eastside visit to Dev: 45 + 542 + 2 Line starter; one seat on the 2 Line after the crosslake opening.
    days: [6], perMonth: () => 1, slot: 'day',
    run(day) {
      const out = timeIn('13:00', '14:00')
      tap(day, out, '45', 'N 85th St & Greenwood Ave N')
      if (day < '2026-03-28') {
        tap(day, out + between(25, 35), '542', '15th Ave NE & NE 43rd St')
        link(day, out + between(60, 75), 'Redmond Technology', 'Wilburton')
      } else link(day, out + between(14, 20), 'Roosevelt', 'Wilburton')
      if (chance(0.2)) return // Dev drives her home
      const back = timeIn('20:00', '22:00')
      if (day < '2026-03-28') {
        link(day, back, 'Wilburton', 'Redmond Technology')
        tap(day, back + between(14, 22), '542', 'Sr 520 & NE 40th St')
        tap(day, back + between(45, 60), '45', 'U District Station - Bay 4')
      } else {
        link(day, back, 'Wilburton', 'Roosevelt')
        tap(day, back + between(28, 36), '45', 'Roosevelt Station - Bay 2')
      }
    },
  },
  {
    // Sister: 45 + Link to Angle Lake, then Federal Way once it opens.
    days: [0], perMonth: () => 1, slot: 'day',
    run(day) {
      const end = day >= '2025-12-07' ? 'Federal Way Downtown' : 'Angle Lake'
      const out = timeIn('11:00', '12:30')
      tap(day, out, '45', 'N 85th St & Greenwood Ave N')
      link(day, out + between(14, 20), 'Roosevelt', end)
      if (chance(1 / 6)) return // Elin drives her home
      const back = timeIn('17:00', '19:00')
      link(day, back, end, 'Roosevelt')
      tap(day, back + between(52, 62), '45', 'Roosevelt Station - Bay 2')
    },
  },
  {
    // Lynnwood hot pot.
    days: [6], perMonth: () => 0.5, slot: 'night',
    run(day) {
      const out = timeIn('17:00', '18:00')
      tap(day, out, '45', 'N 85th St & Greenwood Ave N')
      link(day, out + between(14, 20), 'Roosevelt', 'Lynnwood City Center')
      const back = timeIn('20:30', '22:00')
      link(day, back, 'Lynnwood City Center', 'Roosevelt')
      tap(day, back + between(18, 26), '45', 'Roosevelt Station - Bay 2')
    },
  },
  {
    // Rain hops to dinner on Phinney Ridge.
    days: [4, 5, 6], perMonth: (d) => (rainy(d) ? 2 : 0), slot: 'evening',
    run(day) {
      const out = timeIn('18:00', '19:30')
      tap(day, out, '5', 'Greenwood Ave N & N 85th St')
      if (chance(0.6)) tap(day, out + between(90, 130), '5', 'Phinney Ave N & N 67th St')
    },
  },
  {
    // Kraken after dinner downtown: 5, then the Monorail; E Line home.
    days: [2, 4, 6], perMonth: (d) => ([10, 11, 12, 1, 2, 3, 4].includes(month(d)) ? 0.45 : 0), slot: 'night',
    run(day) {
      const out = timeIn('16:45', '17:30')
      tap(day, out, '5', '3rd Ave & Pine St')
      tap(day, out + between(85, 110), 'MONO', 'Westlake Center')
      tap(day, timeIn('21:45', '22:30', 0), 'E', '7th Ave N & Harrison St')
    },
  },
  {
    // Sounders: 45 + Link.
    days: [6], perMonth: (d) => ([3, 4, 5, 6, 7, 8, 9, 10].includes(month(d)) ? 0.25 : 0), slot: 'night',
    run(day) {
      const out = timeIn('17:00', '18:00')
      tap(day, out, '45', 'N 85th St & Greenwood Ave N')
      link(day, out + between(14, 20), 'Roosevelt', 'Stadium')
      const back = out + between(230, 260)
      link(day, back, 'Stadium', 'Roosevelt')
      tap(day, back + between(20, 28), '45', 'Roosevelt Station - Bay 2')
    },
  },
  {
    // Mariners: 5 + Link from Symphony; Link + 45 home.
    days: [5, 6], perMonth: (d) => ([4, 5, 7, 8, 9].includes(month(d)) && d < '2026-01-01' ? 0.6 : 0), slot: 'night',
    run(day) {
      const out = timeIn('17:15', '18:00')
      tap(day, out, '5', 'Greenwood Ave N & N 85th St')
      link(day, out + between(30, 40), 'Symphony', 'Stadium')
      const back = out + between(250, 280)
      link(day, back, 'Stadium', 'Roosevelt')
      tap(day, back + between(20, 28), '45', 'Roosevelt Station - Bay 2')
    },
  },
]

// ---- Phase 3: Bellevue (Apr 11 – Nov 20 2026) ----

function commuteP3(day) {
  const dow = weekday(day)
  if (dow < 2 || dow > 4) return
  const earlyGym = inRange(day, '2026-06-01', '2026-09-30') && dow === 2 && chance(0.75)
  link(day, earlyGym ? timeIn('6:15', '6:35', 0) : timeIn('7:55', '8:35'), 'Bellevue Downtown', 'Symphony')
  const quarterEnd = [6, 9].includes(month(day)) && Number(day.slice(8)) >= 24 && chance(0.6)
  if (quarterEnd) return link(day, timeIn('19:45', '21:15', 0), 'Symphony', 'Bellevue Downtown')
  const r = random()
  if (r < 0.7) link(day, timeIn('17:00', '17:50'), 'Symphony', 'Bellevue Downtown')
  else if (r < 0.95) link(day, timeIn('18:00', '19:15'), 'Westlake', 'Bellevue Downtown')
  else link(day, timeIn('18:30', '19:15'), 'Symphony', 'Bellevue Downtown')
}

const P3 = [
  {
    // Seattle nights on the 2 Line.
    days: [5, 6], perMonth: (d) => (summer(d) ? 4 : 3), slot: 'night',
    run(day) {
      link(day, timeIn('18:30', '20:00'), 'Bellevue Downtown', 'Capitol Hill')
      if (!chance(0.25)) link(day, Math.min(T('23:45'), nightEnd(day, '22:30', '23:45')), 'Capitol Hill', 'Bellevue Downtown')
    },
  },
  {
    // Ballard: 2 Line + D Line.
    days: [6], perMonth: () => 1, slot: 'night',
    run(day) {
      const out = timeIn('17:30', '19:00')
      link(day, out, 'Bellevue Downtown', 'Westlake')
      tap(day, out + between(28, 36), 'D', '3rd Ave & Pike St')
      if (noRideHome()) return
      const back = timeIn('22:00', '23:00', 0)
      tap(day, back, 'D', '15th Ave NW & NW Market St')
      link(day, back + between(22, 30), 'Westlake', 'Bellevue Downtown')
    },
  },
  {
    // Kirkland waterfront brunch (Sun) or dinner (Fri) on the 250.
    days: [0, 5], perMonth: () => 1, slot: 'day',
    run(day) {
      const out = weekday(day) === 0 ? timeIn('10:30', '12:30') : timeIn('18:00', '19:00')
      tap(day, out, '250', 'Bellevue Transit Center - Bay 10')
      tap(day, out + between(110, 180), '250', 'Kirkland Transit Center - Bay 3')
    },
  },
  {
    // Dinner with Sam near his office in Redmond.
    days: [5], perMonth: () => 2, slot: 'night',
    run(day) {
      link(day, timeIn('17:45', '18:45'), 'Bellevue Downtown', 'Downtown Redmond')
      if (!chance(1 / 3)) link(day, timeIn('21:30', '23:00'), 'Downtown Redmond', 'Bellevue Downtown')
    },
  },
  {
    // Rainy Saturday groceries at Crossroads on the B Line.
    days: [6], perMonth: (d) => (month(d) >= 10 ? 1 : 0), slot: 'day', short: true,
    run(day) {
      const out = timeIn('11:00', '14:00')
      tap(day, out, 'B', 'Bellevue Transit Center - Bay 3')
      tap(day, out + between(70, 110), 'B', '156th Ave NE & NE 10th St')
    },
  },
  {
    // Sister in Federal Way: 2 Line, change to the 1 Line at Intl Dist (no new tap).
    days: [0], perMonth: () => 1, slot: 'day',
    run(day) {
      link(day, timeIn('11:00', '12:30'), 'Bellevue Downtown', 'Federal Way Downtown')
      if (!chance(1 / 6)) link(day, timeIn('17:00', '19:00'), 'Federal Way Downtown', 'Bellevue Downtown')
    },
  },
  {
    // Mariners and Sounders.
    days: [5, 6], perMonth: (d) => (inRange(month(d), 5, 9) ? 1 : 0), slot: 'night',
    run(day) {
      const out = timeIn('17:00', '18:00')
      link(day, out, 'Bellevue Downtown', 'Intl Dist/Chinatown')
      link(day, Math.min(T('23:45'), out + between(240, 270)), 'Intl Dist/Chinatown', 'Bellevue Downtown')
    },
  },
]

// ---- One-off days (the profile's §4 dated trips and §7) ----

const ONE_OFF = {
  // P1
  '2023-12-10': (d) => { link(d, T('13:40'), 'Capitol Hill', 'Columbia City'); link(d, T('18:25'), 'Columbia City', 'Capitol Hill') },
  '2023-12-12': (d) => { link(d, timeIn('8:10', '8:50'), 'Capitol Hill', 'Symphony'); tap(d, T('18:14'), 'MONO', 'Westlake Center'); tap(d, T('22:02'), 'MONO', 'Seattle Center'); link(d, T('22:16'), 'Westlake', 'Capitol Hill') },
  '2023-12-21': (d) => { link(d, T('16:52'), 'Capitol Hill', 'SeaTac/Airport') },
  '2023-12-30': (d) => { link(d, T('19:12'), 'SeaTac/Airport', 'Capitol Hill') },
  '2024-01-01': (d) => { link(d, T('10:20'), 'Capitol Hill', 'Stadium'); link(d, T('17:35'), 'Stadium', 'Capitol Hill') },
  '2024-01-16': (d) => { tap(d, T('13:10'), '49', 'Broadway & E Pine St') }, // arctic blast week: one short ride
  '2024-02-24': (d) => { tap(d, T('11:10'), 'FHS', 'Broadway - E Howell St'); link(d, T('14:15'), 'Intl Dist/Chinatown', 'Capitol Hill') },
  '2024-03-16': (d) => { tap(d, T('17:58'), '8', 'E John St & Broadway E - Bay 1'); tap(d, T('21:52'), '8', 'Denny Way & 5th Ave N') },
  '2024-04-27': (d) => {
    link(d, T('10:15'), 'Capitol Hill', 'Westlake'); tap(d, T('10:31'), '545', '4th Ave & Pike St')
    link(d, T('11:12'), 'Redmond Technology', 'South Bellevue'); link(d, T('13:05'), 'South Bellevue', 'Redmond Technology')
    tap(d, T('13:41'), '545', 'Sr 520 & NE 40th St'); link(d, T('14:28'), 'Westlake', 'Capitol Hill')
  },
  '2024-05-04': (d) => { link(d, T('9:45'), 'Capitol Hill', 'Univ of Washington'); link(d, T('14:40'), 'Univ of Washington', 'Capitol Hill') },
  '2024-05-18': (d) => { link(d, T('19:40'), 'Capitol Hill', 'Westlake'); tap(d, T('19:56'), 'D', '3rd Ave & Pike St') }, // Uber home
  '2024-05-25': (d) => { tap(d, T('12:10'), '8', 'E John St & Broadway E - Bay 1'); tap(d, T('17:50'), '8', 'Denny Way & 5th Ave N') },
  '2024-06-08': (d) => { link(d, T('17:42'), 'Capitol Hill', 'Stadium'); link(d, T('21:48'), 'Stadium', 'Capitol Hill') },
  '2024-06-15': (d) => madisonPark(d),
  '2024-06-22': (d) => { link(d, T('11:35'), 'Capitol Hill', 'Westlake'); tap(d, T('11:52'), '40', '3rd Ave & Pine St'); tap(d, T('17:40'), '40', 'Fremont Ave N & N 34th St'); link(d, T('18:10'), 'Westlake', 'Capitol Hill') },
  '2024-06-30': (d) => { link(d, T('10:20'), 'Capitol Hill', 'Westlake') },
  '2024-07-06': (d) => madisonPark(d),
  '2024-07-13': (d) => { link(d, T('9:05'), 'Capitol Hill', 'SeaTac/Airport') },
  '2024-07-21': (d) => { link(d, T('21:10'), 'SeaTac/Airport', 'Capitol Hill') },
  '2024-07-27': (d) => { link(d, T('14:15'), 'Capitol Hill', 'Westlake'); link(d, T('18:40'), 'Westlake', 'Capitol Hill') },
  '2024-08-03': (d) => { link(d, T('11:50'), 'Capitol Hill', 'Columbia City'); link(d, T('17:20'), 'Columbia City', 'Capitol Hill') },
  '2024-08-10': (d) => { link(d, T('10:12'), 'Capitol Hill', 'Pioneer Square'); tap(d, T('10:45'), 'WSF', 'Seattle'); link(d, T('15:20'), 'Pioneer Square', 'Capitol Hill') },
  '2024-08-17': (d) => madisonPark(d),
  '2024-08-24': (d) => { link(d, T('17:40'), 'Capitol Hill', 'Stadium'); link(d, T('21:55'), 'Stadium', 'Capitol Hill') },
  '2024-08-31': (d) => { link(d, T('11:05'), 'Capitol Hill', 'Lynnwood City Center'); link(d, T('14:20'), 'Lynnwood City Center', 'Capitol Hill') },
  '2024-09-01': (d) => { tap(d, T('13:05'), '8', 'E John St & Broadway E - Bay 1'); tap(d, T('22:45'), 'MONO', 'Seattle Center'); link(d, T('23:02'), 'Westlake', 'Capitol Hill') },
  '2024-09-21': (d) => { link(d, T('9:50'), 'Capitol Hill', 'Westlake'); tap(d, T('10:08'), '33', '3rd Ave & Pike St'); tap(d, T('15:35'), '33', 'W Government Way & 36th Ave W'); link(d, T('16:20'), 'Westlake', 'Capitol Hill') },
  '2024-09-24': (d) => { link(d, T('6:05'), 'Capitol Hill', 'SeaTac/Airport') },
  '2024-09-26': (d) => { link(d, T('20:40'), 'SeaTac/Airport', 'Capitol Hill') },
  '2024-10-05': (d) => { link(d, T('10:40'), 'Capitol Hill', 'Lynnwood City Center'); tap(d, T('11:28'), '512', 'Lynnwood City Center Station'); tap(d, T('16:35'), '512', 'Everett Station'); link(d, T('17:15'), 'Lynnwood City Center', 'Capitol Hill') },
  '2024-10-08': (d) => { link(d, timeIn('8:10', '8:40'), 'Capitol Hill', 'Symphony'); tap(d, T('12:52'), 'MONO', 'Westlake Center'); tap(d, T('16:35'), '8', 'Denny Way & 5th Ave N') },
  '2024-10-12': (d) => { link(d, T('19:20'), 'Capitol Hill', 'Westlake'); tap(d, T('19:38'), '40', '3rd Ave & Pine St') }, // Uber home
  '2024-11-09': (d) => { tap(d, T('11:05'), 'FHS', 'Broadway - E Howell St'); tap(d, T('13:30'), 'FHS', '7th & Jackson') },
  '2024-11-19': (d) => { link(d, timeIn('8:10', '8:50'), 'Capitol Hill', 'Symphony'); link(d, T('15:20'), 'Symphony', 'Capitol Hill') },
  '2024-11-20': () => {},
  '2024-11-27': (d) => { link(d, T('15:35'), 'Capitol Hill', 'SeaTac/Airport') },
  '2024-12-01': (d) => { link(d, T('20:05'), 'SeaTac/Airport', 'Capitol Hill') },
  '2024-12-23': (d) => { link(d, T('14:10'), 'Capitol Hill', 'SeaTac/Airport') },
  '2024-12-28': (d) => { link(d, T('18:40'), 'SeaTac/Airport', 'Capitol Hill') },
  '2024-12-31': (d) => { tap(d, T('22:25'), '8', 'E John St & Broadway E - Bay 1'); link(d, T('24:40'), 'Westlake', 'Capitol Hill') },
  '2025-01-12': (d) => { tap(d, T('11:30'), 'FHS', 'Broadway - E Howell St'); tap(d, T('13:50'), 'FHS', '7th & Jackson') },
  '2025-01-19': (d) => { link(d, T('11:05'), 'SODO', 'Angle Lake'); link(d, T('17:40'), 'Angle Lake', 'SODO') },
  // P2
  '2025-02-14': (d) => { tap(d, T('18:40'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('21:50'), '5', '3rd Ave & Union St') },
  '2025-03-04': (d) => { tap(d, T('5:35'), '45', 'N 85th St & Greenwood Ave N'); link(d, T('5:58'), 'Roosevelt', 'SeaTac/Airport') },
  '2025-03-06': (d) => { link(d, T('21:15'), 'SeaTac/Airport', 'Roosevelt'); tap(d, T('22:10'), '45', 'Roosevelt Station - Bay 2') },
  '2025-03-10': (d) => { tap(d, T('7:25'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('16:20'), '5', '3rd Ave & James St') },
  '2025-03-11': (d) => { tap(d, T('7:28'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('14:50'), '5', '3rd Ave & James St') },
  '2025-03-14': (d) => { tap(d, T('19:35'), '5', 'Greenwood Ave N & N 85th St') }, // Uber home
  '2025-03-27': (d) => { tap(d, timeIn('7:55', '8:30'), '5', 'Greenwood Ave N & N 85th St'); link(d, T('18:20'), 'Symphony', 'Stadium'); link(d, T('22:20'), 'Stadium', 'Roosevelt'); tap(d, T('22:48'), '45', 'Roosevelt Station - Bay 2') },
  '2025-04-08': (d) => { tap(d, T('8:12'), '5', 'Greenwood Ave N & N 85th St', { keepStop: true }); tap(d, T('8:13'), '5', 'Greenwood Ave N & N 85th St', { keepStop: true, sameBus: true }); tap(d, timeIn('17:05', '17:50'), '5', '3rd Ave & Union St') },
  '2025-04-16': (d) => { tap(d, T('8:06'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('12:05'), 'SLU', 'Westlake Hub'); tap(d, T('13:25'), 'SLU', 'Fairview & Campus Drive'); tap(d, timeIn('17:05', '17:50'), '5', '3rd Ave & Union St') },
  '2025-04-27': (d) => { tap(d, T('13:10'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('13:48'), 'H', '3rd Ave & Pike St'); tap(d, T('18:15'), 'H', 'Burien Transit Center - Bay 3'); tap(d, T('19:20'), 'E', '3rd Ave & Pike St') },
  '2025-05-02': (d) => { tap(d, T('9:40'), 'E', 'Aurora Ave N & N 85th St'); tap(d, T('11:35'), 'E', '3rd Ave & Seneca St') },
  '2025-05-10': (d) => { tap(d, T('10:05'), '45', 'N 85th St & Greenwood Ave N'); tap(d, T('10:32'), '542', '15th Ave NE & NE 43rd St'); link(d, T('11:10'), 'Redmond Technology', 'Downtown Redmond'); link(d, T('13:45'), 'Downtown Redmond', 'Redmond Technology'); tap(d, T('14:02'), '542', 'Sr 520 & NE 40th St'); tap(d, T('14:40'), '45', 'U District Station - Bay 4') },
  '2025-05-17': (d) => { tap(d, T('16:50'), '45', 'N 85th St & Greenwood Ave N'); link(d, T('17:15'), 'Roosevelt', 'Stadium'); link(d, T('23:05'), 'Stadium', 'Roosevelt'); tap(d, T('23:38'), '45', 'Roosevelt Station - Bay 2') },
  '2025-06-14': (d) => { tap(d, T('8:40'), '45', 'N 85th St & Greenwood Ave N'); link(d, T('9:02'), 'Roosevelt', 'SeaTac/Airport') },
  '2025-06-22': (d) => { link(d, T('15:40'), 'SeaTac/Airport', 'SODO'); tap(d, T('16:55'), '5', '3rd Ave & Union St') },
  '2025-07-12': (d) => waterTaxi(d),
  '2025-07-19': (d) => marymoorP2(d),
  '2025-07-26': (d) => { tap(d, T('18:20'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('22:55'), 'E', '3rd Ave & Pike St') },
  '2025-08-09': (d) => { tap(d, T('9:20'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('10:10'), 'WSF', 'Seattle'); tap(d, T('16:30'), '5', '3rd Ave & Union St') },
  '2025-08-16': (d) => marymoorP2(d),
  '2025-08-23': (d) => waterTaxi(d),
  '2025-08-30': (d) => { tap(d, T('12:40'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('22:50'), 'E', '7th Ave N & Harrison St') },
  '2025-09-13': (d) => { tap(d, T('15:15'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('15:42'), '124', '3rd Ave & Pike St') },
  '2025-09-20': (d) => { tap(d, T('9:30'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('10:05'), '594', '2nd Ave & Marion St'); tap(d, T('16:05'), '594', 'Pacific Ave & S 19th St'); tap(d, T('17:20'), '5', '3rd Ave & Pine St') },
  '2025-10-10': (d) => { tap(d, T('15:30'), '45', 'N 85th St & Greenwood Ave N'); link(d, T('15:52'), 'Roosevelt', 'Stadium'); link(d, T('22:45'), 'Stadium', 'Roosevelt'); tap(d, T('23:15'), '45', 'Roosevelt Station - Bay 2') },
  '2025-10-18': (d) => { tap(d, T('9:20'), '5', 'Greenwood Ave N & N 85th St') }, // the ankle; rideshare home
  '2025-10-21': (d) => uwVisit(d, '9:50'),
  '2025-10-30': (d) => uwVisit(d, '14:00'),
  '2025-11-14': (d) => { tap(d, T('19:46'), '5', 'Greenwood Ave N & N 85th St', { keepStop: true }); tap(d, T('19:58'), '5', 'Phinney Ave N & N 67th St') },
  '2025-11-28': (d) => { tap(d, T('16:25'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('19:40'), 'E', '3rd Ave & Pike St') },
  '2025-12-06': (d) => { tap(d, T('10:40'), '5', 'Greenwood Ave N & N 85th St'); link(d, T('11:15'), 'Symphony', 'Federal Way Downtown'); link(d, T('13:30'), 'Federal Way Downtown', 'Kent Des Moines'); link(d, T('14:25'), 'Kent Des Moines', 'Roosevelt'); tap(d, T('15:20'), '45', 'Roosevelt Station - Bay 2') },
  '2025-12-20': (d) => { tap(d, T('18:50'), '45', 'N 85th St & Greenwood Ave N'); link(d, T('19:12'), 'Roosevelt', 'Capitol Hill'); tap(d, T('24:10'), 'E', '3rd Ave & Pike St') },
  '2025-12-23': (d) => { tap(d, T('13:30'), '45', 'N 85th St & Greenwood Ave N'); link(d, T('13:52'), 'Roosevelt', 'SeaTac/Airport') },
  '2025-12-28': (d) => { link(d, T('19:05'), 'SeaTac/Airport', 'Roosevelt'); tap(d, T('19:58'), '45', 'Roosevelt Station - Bay 2') },
  '2025-12-31': (d) => { tap(d, T('22:05'), '5', 'Greenwood Ave N & N 85th St'); tap(d, T('24:35'), 'E', '7th Ave N & Harrison St') },
  '2026-02-11': (d) => { tap(d, T('7:35'), '45', 'N 85th St & Greenwood Ave N'); link(d, T('7:58'), 'Roosevelt', 'Symphony'); tap(d, T('17:40'), '5', '3rd Ave & Union St') },
  '2026-03-13': () => {},
  // The 2 Line's first day across the lake: she hops off to look around at each new station
  // (Judkins Park, Mercer Island, Bellevue Downtown, Wilburton), then rides home from Wilburton.
  '2026-03-28': (d) => {
    tap(d, T('10:20'), '45', 'N 85th St & Greenwood Ave N'); link(d, T('10:41'), 'Roosevelt', 'Judkins Park')
    link(d, T('11:25'), 'Judkins Park', 'Mercer Island'); link(d, T('12:15'), 'Mercer Island', 'Bellevue Downtown')
    link(d, T('13:20'), 'Bellevue Downtown', 'Wilburton'); link(d, T('15:10'), 'Wilburton', 'Roosevelt'); tap(d, T('15:55'), '45', 'Roosevelt Station - Bay 2')
  },
  // P3
  '2026-04-17': (d) => { link(d, T('15:10'), 'Bellevue Downtown', 'SeaTac/Airport') },
  '2026-04-19': (d) => { link(d, T('18:45'), 'SeaTac/Airport', 'Bellevue Downtown') },
  '2026-04-24': (d) => { tap(d, T('10:15'), '240', 'Bellevue Transit Center - Bay 9'); tap(d, T('11:05'), '153', 'Renton Transit Center - Bay 7'); tap(d, T('13:40'), '153', 'Lind Ave SW & SW 41st St'); tap(d, T('14:20'), '240', 'Renton Transit Center - Bay 3') },
  '2026-05-30': (d) => { link(d, T('19:15'), 'Bellevue Downtown', 'Capitol Hill') }, // Uber home
  '2026-06-09': (d) => { link(d, timeIn('7:55', '8:30'), 'Bellevue Downtown', 'Symphony'); tap(d, T('15:40'), 'G', 'Spring St & 4th Ave'); tap(d, T('17:00'), 'G', 'Madison St & Boylston Ave'); link(d, T('17:24'), 'Symphony', 'Bellevue Downtown') },
  '2026-06-19': (d) => { link(d, T('10:00'), 'Bellevue Downtown', 'Intl Dist/Chinatown'); link(d, T('15:20'), 'Intl Dist/Chinatown', 'Bellevue Downtown') },
  '2026-07-11': (d) => { link(d, T('12:20'), 'Bellevue Downtown', 'Westlake'); tap(d, T('12:50'), 'D', '3rd Ave & Pike St'); tap(d, T('18:30'), 'D', '15th Ave NW & NW Market St'); link(d, T('19:15'), 'Westlake', 'Bellevue Downtown') },
  '2026-07-18': (d) => marymoorP3(d),
  '2026-07-25': (d) => { link(d, T('18:25'), 'Bellevue Downtown', 'Symphony'); link(d, T('22:50'), 'Symphony', 'Bellevue Downtown') },
  '2026-08-01': (d) => { link(d, T('12:45'), 'Bellevue Downtown', 'Mercer Island'); link(d, T('17:25'), 'Mercer Island', 'Bellevue Downtown') },
  '2026-08-08': (d) => { link(d, T('15:10'), 'Bellevue Downtown', 'Capitol Hill'); link(d, T('23:40'), 'Capitol Hill', 'Bellevue Downtown') },
  '2026-08-15': (d) => marymoorP3(d),
  '2026-08-23': (d) => { link(d, T('10:00'), 'Bellevue Downtown', 'Lynnwood City Center'); tap(d, T('11:05'), 'CT130', 'Lynnwood City Center Station'); tap(d, T('16:15'), 'CT130', 'Edmonds Station'); link(d, T('16:55'), 'Lynnwood City Center', 'Bellevue Downtown') },
  '2026-09-05': (d) => { link(d, T('13:00'), 'Bellevue Downtown', 'Westlake'); tap(d, T('13:25'), 'D', '3rd Ave & Pike St'); tap(d, T('22:55'), 'D', '1st Ave N & Republican St'); link(d, T('23:20'), 'Westlake', 'Bellevue Downtown') },
  '2026-09-12': (d) => { link(d, T('9:30'), 'Bellevue Downtown', 'SeaTac/Airport') },
  '2026-09-20': (d) => { link(d, T('21:05'), 'SeaTac/Airport', 'Bellevue Downtown') },
  '2026-09-27': (d) => { link(d, T('10:30'), 'Bellevue Downtown', 'Shoreline South/148th'); tap(d, T('11:22'), '522', 'Shoreline South/148th Station - Bay 3'); tap(d, T('15:30'), '522', 'NE Bothell Way & Kenmore Park & Ride'); link(d, T('16:05'), 'Shoreline South/148th', 'Bellevue Downtown') },
  '2026-10-10': (d) => { tap(d, T('8:40'), '556', 'Bellevue Transit Center - Bay 12'); tap(d, T('15:10'), '556', 'Issaquah Transit Center - Bay 2') },
  '2026-10-17': (d) => { link(d, T('17:40'), 'Bellevue Downtown', 'Westlake'); tap(d, T('18:05'), 'D', '3rd Ave & Pike St'); tap(d, T('22:05'), 'D', '1st Ave N & Republican St'); link(d, T('22:30'), 'Westlake', 'Bellevue Downtown') },
  '2026-10-24': (d) => { link(d, T('12:10'), 'Bellevue Downtown', 'Shoreline South/148th'); link(d, T('16:40'), 'Shoreline South/148th', 'Bellevue Downtown') },
  '2026-10-31': (d) => { link(d, T('20:10'), 'Bellevue Downtown', 'Capitol Hill') }, // Halloween; Uber home
}
/** One-offs on office days that keep the normal commute as well. */
const KEEPS_COMMUTE = new Set(['2025-04-08'].filter(Boolean))
for (const d of Object.keys(ONE_OFF)) special(d)
// Trips away: no commute on the travel days either side.
for (const d of ['2024-09-24', '2024-09-26', '2025-03-04', '2025-03-06', '2025-12-23']) special(d)
remote('2025-10-20', '2025-10-31') // the ankle
remote('2025-11-03')

// More routine helpers used by the one-offs.
function madisonPark(d) {
  const out = timeIn('12:00', '14:00')
  tap(d, out, '11', 'E John St & 12th Ave E')
  tap(d, out + between(250, 320), '11', 'E Madison St & 41st Ave E')
}
function waterTaxi(d) {
  tap(d, T('10:25'), '5', 'Greenwood Ave N & N 85th St')
  tap(d, T('11:20'), '973', 'West Seattle Water Taxi & Colman Dock')
  tap(d, T('16:40'), '973', 'Water Taxi Route & Harbor Ave SW')
  tap(d, T('17:15'), '5', '3rd Ave & Union St')
}
function marymoorP2(d) {
  tap(d, T('16:30'), '45', 'N 85th St & Greenwood Ave N')
  tap(d, T('16:58'), '542', '15th Ave NE & NE 43rd St')
  link(d, T('17:40'), 'Redmond Technology', 'Marymoor Village')
  const back = timeIn('22:15', '23:00', 0)
  link(d, back, 'Marymoor Village', 'Redmond Technology')
  tap(d, back + 18, '545', 'Sr 520 & NE 40th St')
  tap(d, back + 62, 'E', '3rd Ave & Pike St')
}
function marymoorP3(d) {
  link(d, T('17:20'), 'Bellevue Downtown', 'Marymoor Village')
  link(d, timeIn('22:15', '23:00', 0), 'Marymoor Village', 'Bellevue Downtown')
}
function uwVisit(d, start) {
  const out = T(start)
  tap(d, out, '45', 'N 85th St & Greenwood Ave N')
  link(d, out + 22, 'Roosevelt', 'Univ of Washington')
  link(d, out + 135, 'Univ of Washington', 'Roosevelt')
  tap(d, out + 155, '45', 'Roosevelt Station - Bay 2')
}

// G Line appointments (from Nov 2024), straight from work: 6 a year.
const G_DAYS = []
for (let d = '2024-11-05'; d <= END; d = addDays(d, between(45, 75))) if (!AWAY.has(d) && !SPECIAL.has(d)) G_DAYS.push(d)

// M2: the autoload's card expired; declined at Capitol Hill on Mon 2024-03-04, value added in the app.
const autoloadBroken = (day) => inRange(day, '2024-03-01', '2024-03-03')

// ---- Generate ----

const ROUTINES = { 1: P1, 2: P2, 3: P3 }
const COMMUTES = { 1: commuteP1, 2: commuteP2, 3: commuteP3 }

for (const day of E.days(START, END)) {
  if (AWAY.has(day) && !ONE_OFF[day]) continue
  const ph = phase(day)
  if (ONE_OFF[day]) {
    ONE_OFF[day](day)
    if (!KEEPS_COMMUTE.has(day)) continue
  }
  const plan = SPECIAL.get(day)
  const officeDay = !HOLIDAYS.has(day) && !REMOTE.has(day) && !(plan && !plan.commute) && !chance(1 / 15)

  // M2's declined tap replaces the first AM ride that morning.
  if (day === '2024-03-04') {
    link(day, T('8:24'), 'Capitol Hill', 'Symphony', { declined: 40 })
    link(day, T('8:29'), 'Capitol Hill', 'Symphony')
    link(day, timeIn('17:00', '17:45'), 'Symphony', 'Capitol Hill')
    continue
  }

  // Optional trips first (some replace the PM commute).
  let replacedPm = false
  const chosen = []
  if (!plan || plan.optional) {
    const scale = scaleOf(day)
    for (const slot of ['day', 'evening', 'night']) {
      const options = ROUTINES[ph].filter((item) => item.slot === slot && item.days.includes(weekday(day)))
      for (const item of options.sort(() => random() - 0.5)) {
        // Tuned so each year lands in the profile's volume targets (§6).
        const p = ((ph === 1 ? 1.12 : ph === 2 ? 1.4 : 1.8) * item.perMonth(day) * scale) / (4.35 * item.days.length)
        if (item.replacesPm && !officeDay) continue
        if (chance(p)) {
          chosen.push(item)
          if (item.replacesPm) replacedPm = true
          break
        }
      }
    }
    // One outing at a time: a long day trip (Eastside, a sister visit) fills the day, and an evening
    // plan gives way to a night out. Only a short daytime errand combines with an evening.
    const isShort = (item) => (typeof item.short === 'function' ? item.short(day) : item.short)
    const long = chosen.find((item) => item.slot === 'day' && !isShort(item))
    const night = chosen.find((item) => item.slot === 'night')
    const keep = long ? [long] : chosen.filter((item) => !(item.slot === 'evening' && night))
    if (keep.length !== chosen.length) {
      chosen.splice(0, chosen.length, ...keep)
      replacedPm = chosen.some((item) => item.replacesPm)
    }
  }
  if (officeDay) {
    if (G_DAYS.includes(day)) {
      COMMUTES[ph](day) // AM (and PM) as usual, plus the appointment at 4–5pm
      const out = timeIn('16:00', '17:00', 0)
      tap(day, out, 'G', 'Spring St & 4th Ave')
      tap(day, out + between(55, 80), 'G', 'Madison St & Boylston Ave')
    } else if (replacedPm) {
      commuteAmOnly(day, ph) // the evening plan replaces the ride home
    } else COMMUTES[ph](day)
  }
  for (const item of chosen) item.run(day)
}

function commuteAmOnly(day, ph) {
  if (ph === 1) link(day, timeIn('8:10', '8:50'), 'Capitol Hill', 'Symphony')
  else if (ph === 2) tap(day, timeIn('7:55', '8:35'), '5', 'Greenwood Ave N & N 85th St')
  else link(day, timeIn('7:55', '8:35'), 'Bellevue Downtown', 'Symphony')
}

// PugetPass May–Nov 2026: bought in the app around the 25th of the month before.
const PASS_MONTHS = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
for (const m of PASS_MONTHS) {
  const buy = addDays(`${m}-01`, -between(4, 8))
  row(buy, between(T('19:00'), T('22:30')), { location: 'Customer Mobile App', agency: 'Regional', activity: 'Pass loaded on card, PugetPass $3.00', amount: 0 })
}
const lastDay = (m) => addDays(`${m.slice(0, 4)}-${String(Number(m.slice(5)) + 1).padStart(2, '0')}-01`.replace(/-13-/, '-12-'), -1)

const rows = E.build({
  openingBalance: 18.5,
  autoload: (day) => (autoloadBroken(day) ? null : { below: 10, amount: day >= '2025-09-15' ? 50 : 40 }),
  pass: (day) => {
    const m = day.slice(0, 7)
    if (!PASS_MONTHS.includes(m)) return null
    const end = m === '2026-12' ? '2026-12-31' : lastDay(m)
    return { value: 3.0, until: `${Number(end.slice(5, 7))}/${Number(end.slice(8))}/${end.slice(2, 4)}` }
  },
})
writeFileSync(`${root}public/sample-activity.csv`, E.toCsv(rows))
console.log(E.summary(rows))
