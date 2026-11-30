import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildTransitIndex, decodePolyline, type TransitDataFile } from '../transit-data'
import { parseOrcaLocation, scoreText, matchText } from './location'
import { createMatcher, locationKey } from './match'
import { OrcaCsvError, cardNumberFromFileName, parseCsvRows, parseOrcaCsv } from './parse'

const sample = readFileSync(new URL('./fixtures/test-activity.csv', import.meta.url), 'utf8')

const transit: TransitDataFile = {
  version: 1,
  generatedAt: '2026-11-01T00:00:00.000Z',
  agencies: [
    { id: 'kcm', name: 'King County Metro' },
    { id: 'st', name: 'Sound Transit' },
  ],
  routes: [
    { id: 'kcm:10', agency: 'kcm', short: '10', long: 'Capitol Hill - Downtown Seattle', color: null, type: 3 },
    { id: 'kcm:1', agency: 'kcm', short: '1', long: 'Kinnear - Downtown Seattle', color: null, type: 3 },
    { id: 'kcm:E', agency: 'kcm', short: 'E Line', long: 'Aurora Village - Downtown Seattle', color: null, type: 3 },
    { id: 'st:1LINE', agency: 'st', short: '1 Line', long: 'Lynnwood City Center - Angle Lake', color: '#28813F', type: 0 },
    { id: 'kcm:545', agency: 'kcm', short: '545', long: 'Redmond - Seattle', color: null, type: 3 },
    { id: 'st:2LINE', agency: 'st', short: '2 Line', long: 'Lynnwood City Center - Downtown Redmond', color: '#007CAD', type: 0 },
    { id: 'ct:271', agency: 'ct', short: '271', long: 'Gold Bar - Everett Station', color: '#0070C0', type: 3 },
    { id: 'mono:SCM', agency: 'mono', short: 'Monorail', long: 'Seattle Center - Westlake', color: null, type: 12 },
  ],
  stops: [
    ['kcm:578', '3rd Ave & Pine St', 47.611, -122.338, [0, 1]],
    ['kcm:11', 'Broadway E & E John St', 47.619, -122.321, [0]],
    ['kcm:900', '3rd Ave & Pine St', 47.6112, -122.3381, [2]],
    ['kcm:6000', 'Aurora Ave N & N 85th St', 47.69, -122.344, [2]],
    ['st:CH', 'Capitol Hill', 47.619, -122.32, [3]],
    ['st:WL', 'Westlake Station', 47.611, -122.337, [3, 4]],
    ['st:ID', 'Int\'l Dist/Chinatown', 47.598, -122.328, [3, 4]],
    ['st:SYM', 'Symphony', 47.608, -122.336, [3, 4]],
  ],
}

describe('parseOrcaCsv', () => {
  it('parses the sample export', () => {
    const events = parseOrcaCsv(sample, 'Card-Activity-1234.csv')
    expect(events.length).toBeGreaterThan(50)
    const first = events[0]
    expect(first.dateKey).toBe('2026-06-11')
    expect(new Date(first.timestamp).getHours()).toBe(20)
    expect(first.amount).toBe(-3)
    expect(first.kind).toBe('boarding')
    expect(first.stopLabel).toBe('Westlake Station')
  })

  it('classifies reloads and transfers', () => {
    const events = parseOrcaCsv(sample, 'a.csv')
    expect(events.some((event) => event.kind === 'load' && event.locationKind === 'none')).toBe(true)
    expect(events.some((event) => event.kind === 'transfer')).toBe(true)
  })

  it('treats balance transfers between cards as card activity, not rides', () => {
    const csv = '"Date","Time","Location","Agency","Activity","+/-","Balance"\n"3/1/2026","9:00am","Customer Mobile App","Regional","Balance transfer","-$12.00","$23.75"\n'
    const [event] = parseOrcaCsv(csv, 'a.csv')
    expect(event.kind).toBe('load')
    expect(event.locationKind).toBe('none')
  })

  it('rejects files that are not ORCA exports', () => {
    expect(() => parseOrcaCsv('name,email\nA,b\n', 'contacts.csv')).toThrow(OrcaCsvError)
  })

  it('handles quotes, escaped quotes, CRLF and BOM', () => {
    expect(parseCsvRows('﻿"a","b ""c"", d"\r\n1,2\r\n')).toEqual([
      ['a', 'b "c", d'],
      ['1', '2'],
    ])
  })

  it('reads the card number from export file names', () => {
    expect(cardNumberFromFileName('Card-Activity-1234567890123456789.csv')).toBe('1234567890123456789')
    expect(cardNumberFromFileName('Card-Activity-123 (1).csv')).toBe('123')
    expect(cardNumberFromFileName('rides.csv')).toBeNull()
  })
})

describe('parseOrcaLocation', () => {
  it('splits line and stop and strips bay suffixes', () => {
    const parsed = parseOrcaLocation('Line: 10 Capitol Hill - Downtown Seattle, Stop: 3rd Ave & Pine St - Bay 3')
    expect(parsed.lineLabel).toBe('10 Capitol Hill - Downtown Seattle')
    expect(parsed.stopQuery).toBe('3rd Ave & Pine St')
  })

  it('flags taps where ORCA recorded no stop', () => {
    expect(parseOrcaLocation('KCM Bus').noStopRecorded).toBe(true)
    expect(parseOrcaLocation('Autoload').noStopRecorded).toBe(true)
  })

  it('expands ORCA abbreviations for matching', () => {
    expect(scoreText(matchText('Intl Dist/Chinatown Station'), matchText('International District/Chinatown Station'))).toBe(1)
  })
})

describe('matcher', () => {
  const index = buildTransitIndex(transit, { version: 1, entries: {} })
  const matcher = createMatcher(index)
  const events = parseOrcaCsv(sample, 'a.csv')
  const find = (location: string) => events.find((event) => event.rawLocation.includes(location))!

  it('resolves route labels, preferring longer names and the right agency', () => {
    expect(matcher.resolveRoutes('10 Capitol Hill - Downtown Seattle - Interbay', 'King County Metro').map((r) => r.id)).toEqual(['kcm:10'])
    expect(matcher.resolveRoutes('E Line Aurora Village Transit Center - Downtown Seattle', 'King County Metro').map((r) => r.id)).toEqual(['kcm:E'])
    expect(matcher.resolveRoutes('1-Line Northgate - Angle Lake', 'Sound Transit').map((r) => r.id)).toEqual(['st:1LINE'])
    expect(matcher.resolveRoutes('545 Redmond - Seattle', 'Sound Transit').map((r) => r.id)).toEqual(['kcm:545'])
    // ST Express rows have no route number; "Redmond - Seattle" is the 545 bus, not the 2 Line.
    expect(matcher.resolveRoutes('Redmond - Seattle', 'Sound Transit').map((r) => r.id)).toEqual(['kcm:545'])
    expect(matcher.resolveRoutes('East Link', 'Sound Transit').map((r) => r.id)).toEqual(['st:2LINE'])
    expect(matcher.resolveRoutes('Link Light Rail', 'Sound Transit').map((r) => r.id).sort()).toEqual(['st:1LINE', 'st:2LINE'])
    // A Metro route missing from the data never borrows another agency's route with the same number.
    expect(matcher.resolveRoutes('271 Issaquah - University District', 'King County Metro')).toEqual([])
    // ORCA lists the monorail under Metro; it's published in its own feed.
    expect(matcher.resolveRoutes('Seattle Monorail Seattle Monorail', 'King County Metro').map((r) => r.id)).toEqual(['mono:SCM'])
  })

  it('uses the route to pick between stops with the same name', () => {
    const placement = matcher.place(find('Line: 10 Capitol Hill - Downtown Seattle - Interbay, Stop: 3rd Ave & Pine St'), {})
    expect(placement.stop?.id).toBe('kcm:578')
    expect(placement.route?.id).toBe('kcm:10')
  })

  it('places Link stations, including abbreviated names', () => {
    expect(matcher.place(find('Stop: Capitol Hill Station'), {}).stop?.id).toBe('st:CH')
    expect(matcher.place(find('Intl Dist/Chinatown'), {}).stop?.id).toBe('st:ID')
    expect(matcher.place(find('University Street Station'), {}).stop?.id).toBe('st:SYM')
  })

  it('prefers manual picks and verified entries', () => {
    const event = find('Stop: Capitol Hill Station')
    expect(matcher.place(event, { [locationKey(event.rawLocation)]: 'st:WL' }).source).toBe('manual')
    const verified = createMatcher(buildTransitIndex(transit, { version: 1, entries: { [locationKey(event.rawLocation)]: 'st:ID' } }))
    expect(verified.place(event, {}).stop?.id).toBe('st:ID')
  })

  it('leaves stops it cannot find unplaced', () => {
    const placement = matcher.place(find('Stop: SeaTac/Airport Station'), {})
    expect(placement.stop).toBeNull()
    expect(placement.source).toBe('none')
  })
})

describe('decodePolyline', () => {
  it('decodes the reference example', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ])
  })
})

describe('cumulativeByDay', () => {
  it('has a point for every calendar day, including days without rides', async () => {
    const { cumulativeByDay, toRide } = await import('../stats')
    const events = parseOrcaCsv(sample, 'a.csv')
    const rides = events.map((event) => toRide(event, { stop: null, route: null, source: 'none', score: 0 }))
    const points = cumulativeByDay(rides, '2026-05-01', '2026-06-11')
    expect(points[0]).toEqual({ dateKey: '2026-05-01', total: 0 })
    expect(points).toHaveLength(42)
    expect(points.at(-1)!.total).toBe(rides.filter((ride) => ride.kind === 'boarding').length)
    expect(points.every((p, i) => i === 0 || p.total >= points[i - 1].total)).toBe(true)
  })
})

describe('more numbers', () => {
  const ride = (dateKey: string, kind: 'boarding' | 'transfer' = 'boarding') =>
    ({ dateKey, kind, timestamp: Date.parse(`${dateKey}T08:00`) }) as unknown as import('../stats').Ride

  it('finds the longest run of consecutive riding days, across month ends', async () => {
    const { longestStreak } = await import('../stats')
    const rides = ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-03', '2026-02-04'].map((d) => ride(d))
    expect(longestStreak(rides)).toEqual({ days: 3, start: '2026-01-30', end: '2026-02-01' })
    expect(longestStreak([])).toEqual({ days: 0, start: '', end: '' })
  })

  it('finds the busiest day and ignores transfers', async () => {
    const { busiestDay } = await import('../stats')
    const rides = [ride('2026-03-01'), ride('2026-03-02'), ride('2026-03-02'), ride('2026-03-01', 'transfer'), ride('2026-03-01', 'transfer')]
    expect(busiestDay(rides)).toEqual({ dateKey: '2026-03-02', count: 2 })
  })

})

describe('tap-off refunds', () => {
  it('credits a Link tap-off to its tap-on instead of counting it as money loaded', () => {
    const csv = `"Date","Time","Location","Agency","Activity","+/-","Balance"
"5/1/2024","9:20am","Line: Link Light Rail, Stop: Westlake Station","Sound Transit","Tap off, E-purse, Device number: 33012","+$1.25","$41.75"
"5/1/2024","9:05am","Line: Link Light Rail, Stop: Capitol Hill Station","Sound Transit","Boarding, E-purse, Device number: 33008","-$3.50","$40.50"
`
    const events = parseOrcaCsv(csv, 'a.csv')
    const tapOff = events.find((e) => e.activity.startsWith('Tap off'))!
    const boarding = events.find((e) => e.kind === 'boarding')!
    expect(tapOff.kind).toBe('other')
    expect(boarding.refund).toBe(1.25)
  })
})

describe('pass purchases', () => {
  it('treats buying a pass as a load, not a ride at a stop', () => {
    const csv = `"Date","Time","Location","Agency","Activity","+/-","Balance"
"4/26/2026","8:10pm","Customer Mobile App","Regional","Pass loaded on card, PugetPass $3.00","$0.00","$12.40"
`
    const [event] = parseOrcaCsv(csv, 'a.csv')
    expect(event.kind).toBe('load')
    expect(event.locationKind).toBe('none')
  })
})

describe('pass rides', () => {
  it('values a ride a monthly pass paid for at the pass fare', async () => {
    const { passFareOf } = await import('../stats')
    const csv = `"Date","Time","Location","Agency","Activity","+/-","Balance"
"5/12/2026","8:10am","Line: Link Light Rail, Stop: Symphony Station","Sound Transit","Boarding, PugetPass $3.00, Pass valid until 5/31/26
Device number: 33008","$0.00","$12.40"
`
    const [event] = parseOrcaCsv(csv, 'a.csv')
    expect(event.kind).toBe('boarding')
    expect(passFareOf(event)).toBe(3)
  })
})
