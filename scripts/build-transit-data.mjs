#!/usr/bin/env node
// Builds static transit data for the app from the agencies' public GTFS feeds.
//
//   node scripts/build-transit-data.mjs [--fresh]
//
// Outputs:
//   public/data/transit.json          agencies, routes, stops (compact tuples)
//   public/data/shapes/<route>.json   encoded polylines per route
//   public/data/orca-locations.json   ORCA location string -> stop id (migrated
//                                     from ../seattle-transit when available)
//
// Feeds are cached in .cache/gtfs/<agency>.zip for 24 hours (--fresh to bypass).
// A failing feed is skipped with a warning; the script exits non-zero only if
// a required feed (King County Metro or Sound Transit) fails.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { unzipSync } from 'fflate'
import Papa from 'papaparse'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_DIR = join(ROOT, '.cache', 'gtfs')
const OUT_DIR = join(ROOT, 'public', 'data')
const SHAPES_DIR = join(OUT_DIR, 'shapes')
const MAPPING_SOURCE = resolve(ROOT, '..', 'seattle-transit', 'src', 'lib', 'orca-stop-mapping.json')
const MAPPING_SOURCE_FALLBACK = join(homedir(), 'Workspace', 'seattle-transit', 'src', 'lib', 'orca-stop-mapping.json')

const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000
const SIMPLIFY_TOLERANCE_M = 8
const MAX_SHAPES_PER_ROUTE = 4
const MAPPING_MAX_DISTANCE_M = 75
const FRESH = process.argv.includes('--fresh')

// Official feed URLs, as published on Sound Transit's Open Transit Data page
// (https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/otd-downloads).
// Later URLs are fallbacks tried in order if an earlier one fails.
const AGENCIES = [
  {
    id: 'kcm',
    name: 'King County Metro',
    required: true,
    urls: ['https://metro.kingcounty.gov/GTFS/google_transit.zip', 'https://www.soundtransit.org/GTFS-KCM/google_transit.zip'],
  },
  {
    id: 'st',
    name: 'Sound Transit',
    required: true,
    urls: ['https://www.soundtransit.org/GTFS-rail/40_gtfs.zip', 'https://gtfs.sound.obaweb.org/prod/40_gtfs.zip'],
  },
  {
    id: 'ct',
    name: 'Community Transit',
    urls: ['https://www.communitytransit.org/docs/default-source/open-data/gtfs/current.zip', 'https://www.soundtransit.org/GTFS-CT/current.zip'],
  },
  {
    id: 'pt',
    name: 'Pierce Transit',
    urls: ['https://prod.piercetransit.org/GTFS/gtfs.zip', 'https://www.soundtransit.org/GTFS-PT/gtfs.zip'],
  },
  { id: 'et', name: 'Everett Transit', urls: ['https://everett.prod.mapstrat.com/current/google_transit.zip'] },
  { id: 'kt', name: 'Kitsap Transit', urls: ['https://pride.kitsaptransit.com/gtfs/google_transit.zip'] },
  { id: 'wsf', name: 'Washington State Ferries', urls: ['https://business.wsdot.wa.gov/Transit/csv_files/wsf/google_transit.zip'] },
  { id: 'mono', name: 'Seattle Center Monorail', urls: ['https://raw.githubusercontent.com/Seattle-Monorail-Services/gtfs/main/96_gtfs.zip'] },
]

// Old OneBusAway agency prefixes, used as a tie-breaker when migrating the mapping.
const OBA_AGENCY = { 1: 'kcm', 3: 'pt', 20: 'kt', 29: 'ct', 40: 'st', 95: 'wsf', 96: 'mono', 97: 'et' }

// ---------------------------------------------------------------------------
// Utilities

const t0 = performance.now()
const log = (...args) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)}s]`, ...args)
const warn = (...args) => console.warn('WARNING:', ...args)

function normalizeSearchText(value) {
  return value.toLowerCase().normalize('NFKD').replace(/\p{Diacritic}/gu, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const naturalCompare = (a, b) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)

const round5 = (n) => Math.round(n * 1e5) / 1e5

function haversineM(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180
  const dLat = (lat2 - lat1) * toRad
  const dLon = (lon2 - lon1) * toRad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(a)))
}

function formatBytes(n) {
  return n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(2)} MB`
}

// ---------------------------------------------------------------------------
// Download with cache

async function fetchFeed(agency) {
  mkdirSync(CACHE_DIR, { recursive: true })
  const file = join(CACHE_DIR, `${agency.id}.zip`)
  if (!FRESH && existsSync(file) && Date.now() - statSync(file).mtimeMs < CACHE_MAX_AGE_MS) {
    log(`${agency.id}: using cached ${file}`)
    return new Uint8Array(readFileSync(file))
  }
  const errors = []
  for (const url of agency.urls) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180_000), headers: { 'user-agent': 'orca-transit-data-builder' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = new Uint8Array(await res.arrayBuffer())
      if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error('response is not a zip file')
      writeFileSync(file, buf)
      log(`${agency.id}: downloaded ${formatBytes(buf.length)} from ${url}`)
      return buf
    } catch (err) {
      errors.push(`${url}: ${err.message}`)
    }
  }
  throw new Error(`could not download feed (${errors.join('; ')})`)
}

// ---------------------------------------------------------------------------
// CSV reading

function unzipFiles(zip, names) {
  const wanted = new Set(names)
  const files = unzipSync(zip, { filter: (f) => wanted.has(f.name.split('/').pop()) })
  const out = {}
  for (const [path, data] of Object.entries(files)) out[path.split('/').pop()] = data
  return out
}

const decoder = new TextDecoder('utf-8')

// Small files: parse fully with papaparse into objects.
function parseCsv(bytes) {
  if (!bytes) return []
  const text = decoder.decode(bytes).replace(/^﻿/, '')
  const { data } = Papa.parse(text, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim() })
  return data
}

function splitCsvLine(line) {
  if (!line.includes('"')) return line.split(',')
  const out = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++ } else inQuotes = false
      } else cur += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') { out.push(cur); cur = '' }
    else cur += c
  }
  out.push(cur)
  return out
}

// Large files (stop_times, shapes): decode in slices and hand each row to `onRow`
// as an array, without materializing the whole file as one string.
function streamCsv(bytes, columns, onRow) {
  if (!bytes) return false
  const dec = new TextDecoder('utf-8')
  const SLICE = 8 * 1024 * 1024
  let carry = ''
  let header = null
  let idx = null
  let pending = '' // a row whose quoted field spans a newline
  const handleLine = (raw) => {
    let line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (pending) { line = pending + '\n' + line; pending = '' }
    if (line.includes('"') && (line.split('"').length - 1) % 2 === 1) { pending = line; return }
    if (!header) {
      header = splitCsvLine(line.replace(/^﻿/, '')).map((h) => h.trim())
      idx = columns.map((c) => header.indexOf(c))
      return
    }
    if (!line) return
    const cells = splitCsvLine(line)
    onRow(idx.map((i) => (i < 0 ? undefined : cells[i]?.trim())))
  }
  for (let off = 0; off < bytes.length; off += SLICE) {
    const text = carry + dec.decode(bytes.subarray(off, Math.min(bytes.length, off + SLICE)), { stream: off + SLICE < bytes.length })
    const lines = text.split('\n')
    carry = lines.pop()
    for (const l of lines) handleLine(l)
  }
  carry += dec.decode()
  if (carry) handleLine(carry)
  if (pending) { const p = pending; pending = ''; handleLine(p.replace(/\n/g, ' ')) }
  return header !== null
}

// ---------------------------------------------------------------------------
// Geometry: Douglas–Peucker and Google polyline encoding

function simplify(points, toleranceM) {
  if (points.length <= 2) return points
  const lat0 = points.reduce((s, p) => s + p[0], 0) / points.length
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180)
  const ky = 110540
  const xy = points.map(([lat, lon]) => [lon * kx, lat * ky])
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const tol2 = toleranceM * toleranceM
  const stack = [[0, points.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    const [ax, ay] = xy[a]
    const [bx, by] = xy[b]
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    let maxD = -1
    let maxI = -1
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i]
      let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
      t = t < 0 ? 0 : t > 1 ? 1 : t
      const ex = ax + t * dx - px
      const ey = ay + t * dy - py
      const d = ex * ex + ey * ey
      if (d > maxD) { maxD = d; maxI = i }
    }
    if (maxD > tol2) {
      keep[maxI] = 1
      stack.push([a, maxI], [maxI, b])
    }
  }
  return points.filter((_, i) => keep[i])
}

function encodePolyline(points) {
  let out = ''
  let prevLat = 0
  let prevLon = 0
  const enc = (v) => {
    let n = v < 0 ? ~(v << 1) : v << 1
    let s = ''
    while (n >= 0x20) {
      s += String.fromCharCode((0x20 | (n & 0x1f)) + 63)
      n >>>= 5
    }
    return s + String.fromCharCode(n + 63)
  }
  for (const [lat, lon] of points) {
    const ilat = Math.round(lat * 1e5)
    const ilon = Math.round(lon * 1e5)
    out += enc(ilat - prevLat) + enc(ilon - prevLon)
    prevLat = ilat
    prevLon = ilon
  }
  return out
}

// ---------------------------------------------------------------------------
// Per-feed processing

function normalizeColor(c) {
  const v = (c ?? '').trim().replace(/^#/, '')
  return /^[0-9a-fA-F]{6}$/.test(v) ? `#${v.toUpperCase()}` : null
}

function processFeed(agency, zip) {
  const small = unzipFiles(zip, ['routes.txt', 'trips.txt', 'stops.txt'])
  if (!small['routes.txt'] || !small['trips.txt'] || !small['stops.txt']) throw new Error('feed is missing routes.txt, trips.txt or stops.txt')
  const p = agency.id + ':'

  const routes = new Map() // gtfs route id -> route
  for (const r of parseCsv(small['routes.txt'])) {
    if (!r.route_id) continue
    routes.set(r.route_id, {
      id: p + r.route_id,
      agency: agency.id,
      short: (r.route_short_name ?? '').trim(),
      // KCM leaves route_long_name empty and puts the name in route_desc.
      long: (r.route_long_name ?? '').trim() || (r.route_desc ?? '').trim(),
      color: normalizeColor(r.route_color),
      type: Number.parseInt(r.route_type, 10),
    })
  }

  const tripRoute = new Map() // trip id -> gtfs route id
  const tripShape = [] // [routeId, shapeId, direction]
  for (const t of parseCsv(small['trips.txt'])) {
    if (!t.trip_id || !routes.has(t.route_id)) continue
    tripRoute.set(t.trip_id, t.route_id)
    if (t.shape_id) tripShape.push([t.route_id, t.shape_id, t.direction_id ?? ''])
  }

  const stops = new Map() // gtfs stop id -> raw stop
  for (const s of parseCsv(small['stops.txt'])) {
    if (!s.stop_id) continue
    stops.set(s.stop_id, {
      id: s.stop_id,
      name: (s.stop_name ?? '').trim(),
      lat: Number.parseFloat(s.stop_lat),
      lon: Number.parseFloat(s.stop_lon),
      type: Number.parseInt(s.location_type || '0', 10) || 0,
      parent: (s.parent_station ?? '').trim(),
    })
  }

  // stop id -> Set of gtfs route ids, from stop_times. Also each route's longest trip, as the
  // route's stop order (line diagrams space stops by it). stop_times is grouped by trip.
  const { 'stop_times.txt': stopTimesBytes } = unzipFiles(zip, ['stop_times.txt'])
  if (!stopTimesBytes) throw new Error('feed is missing stop_times.txt')
  const stopRoutes = new Map()
  const routeOrder = new Map() // gtfs route id -> [stop ids], longest trip
  let lastTrip = null
  let lastRoute
  let tripStops = [] // [sequence, stop id] for the current trip
  const finishTrip = () => {
    if (lastRoute === undefined || tripStops.length < 2) return
    const best = routeOrder.get(lastRoute)
    if (best && best.length >= tripStops.length) return
    routeOrder.set(lastRoute, tripStops.sort((a, b) => a[0] - b[0]).map(([, id]) => id))
  }
  let rows = 0
  streamCsv(stopTimesBytes, ['trip_id', 'stop_id', 'stop_sequence'], ([tripId, stopId, sequence]) => {
    rows++
    if (tripId !== lastTrip) {
      finishTrip()
      lastTrip = tripId
      lastRoute = tripRoute.get(tripId)
      tripStops = []
    }
    if (lastRoute === undefined || !stopId) return
    tripStops.push([Number.parseInt(sequence, 10) || 0, stopId])
    let set = stopRoutes.get(stopId)
    if (!set) stopRoutes.set(stopId, (set = new Set()))
    set.add(lastRoute)
  })
  finishTrip()
  log(`${agency.id}: ${routes.size} routes, ${tripRoute.size} trips, ${stops.size} stops, ${rows} stop_times`)

  // Shapes
  const shapeLines = new Map() // gtfs route id -> [encoded polylines]
  const usedShapes = new Set(tripShape.map(([, s]) => s))
  const { 'shapes.txt': shapesBytes } = usedShapes.size ? unzipFiles(zip, ['shapes.txt']) : {}
  if (shapesBytes) {
    const pts = new Map() // shape id -> [[seq, lat, lon]]
    streamCsv(shapesBytes, ['shape_id', 'shape_pt_lat', 'shape_pt_lon', 'shape_pt_sequence'], ([id, lat, lon, seq]) => {
      if (!usedShapes.has(id)) return
      const la = Number.parseFloat(lat)
      const lo = Number.parseFloat(lon)
      if (!Number.isFinite(la) || !Number.isFinite(lo)) return
      let arr = pts.get(id)
      if (!arr) pts.set(id, (arr = []))
      arr.push([Number.parseFloat(seq), la, lo])
    })
    const encoded = new Map() // shape id -> polyline
    const encodeShape = (id) => {
      if (encoded.has(id)) return encoded.get(id)
      const arr = pts.get(id)
      let line = null
      if (arr && arr.length >= 2) {
        arr.sort((a, b) => a[0] - b[0])
        line = encodePolyline(simplify(arr.map(([, la, lo]) => [la, lo]), SIMPLIFY_TOLERANCE_M))
      }
      encoded.set(id, line)
      return line
    }
    // route -> polyline -> { trips, byDir: Map(dir -> trips) }
    const usage = new Map()
    for (const [routeId, shapeId, dir] of tripShape) {
      const line = encodeShape(shapeId)
      if (!line) continue
      let byLine = usage.get(routeId)
      if (!byLine) usage.set(routeId, (byLine = new Map()))
      let u = byLine.get(line)
      if (!u) byLine.set(line, (u = { trips: 0, byDir: new Map() }))
      u.trips++
      u.byDir.set(dir, (u.byDir.get(dir) ?? 0) + 1)
    }
    for (const [routeId, byLine] of usage) {
      const ranked = [...byLine.entries()].sort((a, b) => b[1].trips - a[1].trips || naturalCompare(a[0], b[0]))
      const chosen = new Set()
      const dirs = [...new Set(ranked.flatMap(([, u]) => [...u.byDir.keys()]))].sort()
      for (const dir of dirs) {
        let best = null
        let bestN = 0
        for (const [line, u] of ranked) {
          const n = u.byDir.get(dir) ?? 0
          if (n > bestN) { best = line; bestN = n }
        }
        if (best) chosen.add(best)
      }
      for (const [line] of ranked) {
        if (chosen.size >= MAX_SHAPES_PER_ROUTE) break
        chosen.add(line)
      }
      shapeLines.set(routeId, ranked.map(([line]) => line).filter((l) => chosen.has(l)))
    }
  } else {
    log(`${agency.id}: no shapes.txt, skipping shapes`)
  }

  // Fold platforms into parent stations; drop entrances, nodes, boarding areas.
  const rootOf = (stop) => {
    let cur = stop
    const seen = new Set()
    while (cur.parent && stops.has(cur.parent) && !seen.has(cur.parent)) {
      seen.add(cur.id)
      cur = stops.get(cur.parent)
    }
    return cur
  }
  const folded = new Map() // output gtfs stop id -> { stop, routes:Set }
  for (const stop of stops.values()) {
    if (stop.type >= 2) continue
    const served = stopRoutes.get(stop.id)
    const root = rootOf(stop)
    if (root.type >= 2) continue
    let entry = folded.get(root.id)
    if (!entry) folded.set(root.id, (entry = { stop: root, routes: new Set() }))
    if (served) for (const r of served) entry.routes.add(r)
  }

  const outStops = []
  for (const { stop, routes: rs } of folded.values()) {
    if (!rs.size) continue
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) continue
    outStops.push({ id: p + stop.id, name: stop.name, lat: round5(stop.lat), lon: round5(stop.lon), routes: [...rs].map((r) => p + r) })
  }

  const outShapes = new Map()
  for (const [routeId, lines] of shapeLines) outShapes.set(p + routeId, lines)

  // Route stop orders, in output stop ids (platforms folded into their stations, repeats dropped).
  const outOrder = new Map()
  for (const [routeId, ids] of routeOrder) {
    const order = []
    for (const id of ids) {
      const stop = stops.get(id)
      if (!stop) continue
      const root = rootOf(stop)
      const outId = p + root.id
      if (order.at(-1) !== outId) order.push(outId)
    }
    if (order.length >= 2) outOrder.set(p + routeId, order)
  }

  return { routes: [...routes.values()], stops: outStops, shapes: outShapes, order: outOrder }
}

// ---------------------------------------------------------------------------
// ORCA location mapping migration

function migrateMapping(stops) {
  const source = [MAPPING_SOURCE, MAPPING_SOURCE_FALLBACK].find((f) => existsSync(f))
  if (!source) {
    log('orca-locations: source mapping not found, keeping existing orca-locations.json')
    return null
  }
  const entriesIn = JSON.parse(readFileSync(source, 'utf8'))
  // Generic words carry no identity ("3rd Ave & Pine St" vs "Pine St & 4th Ave").
  const GENERIC = new Set(['and', 'at', 'the', 'of', 'st', 'ave', 'av', 'rd', 'way', 'blvd', 'dr', 'pl', 'station', 'bay', 'n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'nb', 'sb', 'eb', 'wb'])
  const tokens = (s) => new Set(normalizeSearchText(s).split(' ').filter((t) => t && !GENERIC.has(t)))
  const stopTokens = stops.map((s) => tokens(s[1]))
  // Grid index (~0.001 deg cells) for fast neighbourhood lookup.
  const cell = (lat, lon) => `${Math.floor(lat * 1000)},${Math.floor(lon * 1000)}`
  const grid = new Map()
  stops.forEach((s, i) => {
    const k = cell(s[2], s[3])
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k).push(i)
  })

  const entries = {}
  const skipped = []
  let conflicts = 0
  for (const e of entriesIn) {
    if (typeof e.lat !== 'number' || typeof e.lon !== 'number' || !e.location) { skipped.push({ ...e, reason: 'no coordinates' }); continue }
    const key = normalizeSearchText(e.location)
    const stopPart = e.location.match(/Stop:\s*(.*)$/)?.[1] ?? e.location
    const want = tokens(stopPart)
    const wantAgency = OBA_AGENCY[String(e.stopId ?? '').split('_')[0]]
    const cands = []
    const la = Math.floor(e.lat * 1000)
    const lo = Math.floor(e.lon * 1000)
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (const i of grid.get(`${la + dy},${lo + dx}`) ?? []) {
          const d = haversineM(e.lat, e.lon, stops[i][2], stops[i][3])
          if (d > MAPPING_MAX_DISTANCE_M) continue
          let common = 0
          for (const t of want) if (stopTokens[i].has(t)) common++
          const overlap = want.size ? common / new Set([...want, ...stopTokens[i]]).size : 0
          const sameAgency = stops[i][0].startsWith(wantAgency + ':')
          // Name overlap dominates; same agency as the old OBA id and proximity break near-ties.
          cands.push({ i, d, overlap, score: overlap + (sameAgency ? 0.2 : 0) - d / 1000 })
        }
      }
    }
    if (!cands.length) { skipped.push({ ...e, reason: `no stop within ${MAPPING_MAX_DISTANCE_M} m` }); continue }
    cands.sort((a, b) => b.score - a.score || a.d - b.d || a.i - b.i)
    // Don't map onto an unrelated stop (e.g. a busway stop next to a rail station
    // whose old coordinates were off): require at least one shared distinctive word.
    if (want.size && cands[0].overlap === 0) { skipped.push({ ...e, reason: `no name match within ${MAPPING_MAX_DISTANCE_M} m` }); continue }
    const id = stops[cands[0].i][0]
    if (entries[key] && entries[key] !== id) conflicts++
    entries[key] = id
  }
  const sorted = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => naturalCompare(a, b)))
  return { data: { version: 1, entries: sorted }, migrated: Object.keys(sorted).length, skipped, conflicts, source }
}

// ---------------------------------------------------------------------------
// Main

async function main() {
  const results = []
  const failedRequired = []
  for (const agency of AGENCIES) {
    try {
      const zip = await fetchFeed(agency)
      results.push({ agency, ...processFeed(agency, zip) })
    } catch (err) {
      warn(`${agency.id} (${agency.name}) failed: ${err.message}`)
      if (agency.required) failedRequired.push(agency.id)
    }
  }
  if (failedRequired.length) {
    console.error(`ERROR: required feed(s) failed: ${failedRequired.join(', ')}; not writing output`)
    process.exit(1)
  }

  const agencyOrder = new Map(AGENCIES.map((a, i) => [a.id, i]))
  const gtfsId = (id) => id.slice(id.indexOf(':') + 1)

  const routes = results.flatMap((r) => r.routes)
  routes.sort((a, b) =>
    agencyOrder.get(a.agency) - agencyOrder.get(b.agency) ||
    naturalCompare(a.short, b.short) || naturalCompare(a.long, b.long) || naturalCompare(gtfsId(a.id), gtfsId(b.id)))
  const routeIndex = new Map(routes.map((r, i) => [r.id, i]))

  const stopsRaw = results.flatMap((r) => r.stops)
  stopsRaw.sort((a, b) => {
    const aa = a.id.slice(0, a.id.indexOf(':'))
    const ba = b.id.slice(0, b.id.indexOf(':'))
    return agencyOrder.get(aa) - agencyOrder.get(ba) || naturalCompare(gtfsId(a.id), gtfsId(b.id))
  })
  const stops = stopsRaw.map((s) => [s.id, s.name, s.lat, s.lon, s.routes.map((r) => routeIndex.get(r)).sort((a, b) => a - b)])
  const stopIndex = new Map(stopsRaw.map((s, i) => [s.id, i]))
  const orders = new Map(results.flatMap((r) => [...r.order]))

  const transit = {
    version: 1,
    generatedAt: new Date().toISOString(),
    agencies: results.map(({ agency }) => ({ id: agency.id, name: agency.name })),
    // `order`: the route's stops in running order (its longest trip), as indexes into `stops`.
    routes: routes.map(({ id, agency, short, long, color, type }) => {
      const order = (orders.get(id) ?? []).map((stopId) => stopIndex.get(stopId)).filter((i) => i !== undefined)
      return { id, agency, short, long, color, type, ...(order.length >= 2 ? { order } : {}) }
    }),
    stops,
  }
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, 'transit.json'), JSON.stringify(transit))
  log(`transit.json: ${routes.length} routes, ${stops.length} stops`)

  // Shapes: rewrite the directory so routes that disappeared lose their file.
  rmSync(SHAPES_DIR, { recursive: true, force: true })
  mkdirSync(SHAPES_DIR, { recursive: true })
  let shapeFiles = 0
  for (const { shapes } of results) {
    for (const [id, lines] of shapes) {
      if (!lines.length || !routeIndex.has(id)) continue
      writeFileSync(join(SHAPES_DIR, `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`), JSON.stringify({ id, lines }))
      shapeFiles++
    }
  }
  log(`shapes: ${shapeFiles} files`)

  const mapping = migrateMapping(stops)
  if (mapping) {
    writeFileSync(join(OUT_DIR, 'orca-locations.json'), JSON.stringify(mapping.data, null, 1) + '\n')
    log(`orca-locations.json: ${mapping.migrated} entries migrated, ${mapping.skipped.length} skipped${mapping.conflicts ? `, ${mapping.conflicts} key conflicts` : ''}`)
    for (const e of mapping.skipped) log(`  skipped (${e.reason}): ${e.location} [${e.stopId}]`)
  }

  const skippedAgencies = AGENCIES.filter((a) => !results.some((r) => r.agency === a)).map((a) => a.id)
  if (skippedAgencies.length) warn(`skipped agencies: ${skippedAgencies.join(', ')}`)
  log('done')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
