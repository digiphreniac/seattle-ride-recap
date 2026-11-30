import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkFollowCamera } from './followCamera.check'
import { createMatcher } from './orca/match'
import { parseOrcaCsv } from './orca/parse'
import { buildSchedule } from './replaySchedule'
import { toRide } from './stats'
import { buildTransitIndex } from './transit-data'

// Runs against real card exports kept locally in .real-cards/ (gitignored), so it's skipped elsewhere.
const cards = new URL('../../.real-cards/', import.meta.url)
const dataPath = new URL('../../public/data/transit.json', import.meta.url)
const locationsPath = new URL('../../public/data/orca-locations.json', import.meta.url)
const files = existsSync(cards) && existsSync(dataPath) ? readdirSync(cards).filter((f) => f.endsWith('.csv')) : []

describe.skipIf(!files.length)('follow camera on real cards', () => {
  const index = files.length ? buildTransitIndex(JSON.parse(readFileSync(dataPath, 'utf8')), JSON.parse(readFileSync(locationsPath, 'utf8'))) : null
  for (const [n, file] of files.entries()) {
    it(`card ${n + 1}: every ring is calm and in view, every move within limits`, () => {
      const matcher = createMatcher(index!)
      const events = parseOrcaCsv(readFileSync(new URL(file, cards), 'utf8'), file).sort((a, b) => a.timestamp - b.timestamp)
      const result = checkFollowCamera(buildSchedule(events.map((e) => toRide(e, matcher.place(e, {})))))
      const q = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * p)] ?? 0
      const bad = result.rings.filter((r) => !r.calm)
      if (process.env.SHOW_CAMERA) {
        const m = result.moves
        console.log(
          `card ${n + 1}: ${(result.total / 60).toFixed(1)} min, ${result.rings.length} rings, ${m.length} moves, ` +
            `move s med ${q(m.map((x) => x.seconds), 0.5).toFixed(2)}; pan p90 ${q(m.map((x) => x.pan), 0.9).toFixed(2)} max ${q(m.map((x) => x.pan), 1).toFixed(2)}; ` +
            `zoom p90 ${q(m.map((x) => x.zoom), 0.9).toFixed(2)} max ${q(m.map((x) => x.zoom), 1).toFixed(2)}; accel p90 ${q(m.map((x) => x.accel), 0.9).toFixed(2)} max ${q(m.map((x) => x.accel), 1).toFixed(2)}; ` +
            `gap min ${q(result.gaps, 0).toFixed(2)}, gaps < 3 s: ${result.gaps.filter((g) => g < 3).length}`,
        )
        for (const r of bad) console.log(`  ring ${new Date(r.timestamp).toISOString().slice(0, 16)} b${r.beat} pan ${r.pan.toFixed(2)} zoom ${r.zoom.toFixed(2)} edge ${r.edge.toFixed(2)}`)
      }
      expect(bad.length).toBe(0)
    })
  }
})
