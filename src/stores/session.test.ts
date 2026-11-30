import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Storage is IndexedDB in the browser; here it's a no-op.
vi.mock('../lib/storage', () => ({
  loadSavedFiles: async () => [],
  loadManualPicks: async () => ({}),
  saveFiles: async () => {},
  saveManualPicks: async () => {},
  readListPreference: () => [],
  writeListPreference: () => {},
}))

const { useSession } = await import('./session')
const fixture = readFileSync(new URL('../lib/orca/fixtures/test-activity.csv', import.meta.url), 'utf8')
const sample = `"Date","Time","Location","Agency","Activity","+/-","Balance"
"1/5/2024","8:10am","Line: Link Light Rail, Stop: Capitol Hill Station","Sound Transit","Boarding, E-purse, Device number: 33008","-$3.00","$40.00"
`

describe('your own file and the sample', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('fetch', async () => new Response(sample))
  })

  it('replaces the sample instead of mixing the sample rider into your rides', async () => {
    const session = useSession()
    await session.loadSample()
    expect(session.isSample).toBe(true)

    await session.addFiles([new File([fixture], 'Card-Activity-1234.csv')])
    expect(session.isSample).toBe(false)
    expect(session.files.map((f) => f.name)).toEqual(['Card-Activity-1234.csv'])
    expect(session.events.every((e) => e.sourceFile === 'Card-Activity-1234.csv')).toBe(true)
    expect(session.switchedFromSample).toBe(true)
  })

  it('keeps the sample when none of your files can be read', async () => {
    const session = useSession()
    await session.loadSample()
    await session.addFiles([new File(['not,an,orca,file'], 'notes.csv')])
    expect(session.isSample).toBe(true)
    expect(session.error).toBeTruthy()
    expect(session.switchedFromSample).toBe(false)
  })
})

describe('cards', () => {
  beforeEach(() => setActivePinia(createPinia()))
  const two = async () => {
    const session = useSession()
    // The same rows on two different cards (two people riding together): both are kept.
    await session.addFiles([new File([fixture], 'Card-Activity-1111.csv'), new File([fixture], 'Card-Activity-2222.csv')])
    return session
  }

  it('keeps identical rows from two different cards, and still drops repeats within a card', async () => {
    const session = await two()
    const perCard = session.files[0].rows
    expect(session.files[1].rows).toBe(perCard)
    // The same card downloaded again: nothing new, and still two cards.
    await session.addFiles([new File([fixture], 'Card-Activity-1111 (2).csv')])
    expect(session.files.at(-1)!.rows).toBe(0)
    expect(session.cards).toHaveLength(2)
  })

  it('leaves a switched-off card out of every ride, and brings it back', async () => {
    const session = await two()
    const both = session.rides.length
    session.setCardIncluded('card:2222', false)
    expect(session.rides.length).toBe(both / 2)
    expect(session.cards.find((c) => c.key === 'card:2222')!.included).toBe(false)
    session.setCardIncluded('card:1111', false)
    expect(session.allExcluded).toBe(true)
    session.setCardIncluded('card:1111', true)
    session.setCardIncluded('card:2222', true)
    expect(session.rides.length).toBe(both)
  })

  it('forgets one card and keeps the other', async () => {
    const session = await two()
    await session.forgetCard('card:1111')
    expect(session.cards.map((c) => c.key)).toEqual(['card:2222'])
    expect(session.events.every((e) => e.sourceFile === 'Card-Activity-2222.csv')).toBe(true)
  })
})
