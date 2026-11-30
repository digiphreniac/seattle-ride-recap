import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildTransitIndex } from '../transit-data'
import { createMatcher } from './match'
import { parseOrcaCsv } from './parse'

const dataPath = new URL('../../../public/data/transit.json', import.meta.url)
const locationsPath = new URL('../../../public/data/orca-locations.json', import.meta.url)
const files = {
  'test fixture': new URL('./fixtures/test-activity.csv', import.meta.url),
  'Try it with sample data file': new URL('../../../public/sample-activity.csv', import.meta.url),
}

// Runs against the generated GTFS data, so it is skipped until `npm run data` has been run.
describe.skipIf(!existsSync(dataPath))('sample export against real transit data', () => {
  it.each(Object.entries(files))('places every stop and route in the %s', (_, samplePath) => {
    const index = buildTransitIndex(JSON.parse(readFileSync(dataPath, 'utf8')), JSON.parse(readFileSync(locationsPath, 'utf8')))
    const matcher = createMatcher(index)
    const all = parseOrcaCsv(readFileSync(samplePath, 'utf8'), 'sample.csv')
    const lines = [...new Map(all.filter((e) => e.lineLabel && e.lineLabel !== 'KCM Bus').map((e) => [`${e.agency}|${e.lineLabel}`, e])).values()]
    expect(lines.filter((e) => !matcher.resolveRoutes(e.lineLabel, e.agency).length).map((e) => e.lineLabel)).toEqual([])
    const events = all.filter((event) => event.locationKind === 'stop')
    const results = [...new Map(events.map((event) => [event.rawLocation, event])).values()].map((event) => {
      const placement = matcher.place(event, {})
      return `${placement.source.padEnd(8)} ${event.rawLocation} → ${placement.stop?.name ?? '—'} [${placement.route?.label ?? '—'}]`
    })
    if (process.env.SHOW_MATCHES) console.log(results.join('\n'))
    expect(results.filter((line) => line.startsWith('none'))).toEqual([])
  })
})
