import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { createMatcher, locationKey, type Placement } from '../lib/orca/match'
import { cardNumberFromFileName, OrcaCsvError, parseOrcaCsv, type ActivityKind, type OrcaEvent } from '../lib/orca/parse'
import { dateFromKey, dateKeyOf, daysInRange, isRide, toRide, type Ride } from '../lib/stats'
import { loadSavedFiles, loadManualPicks, readListPreference, saveFiles, saveManualPicks, writeListPreference, type SavedFile } from '../lib/storage'
import { loadTransitIndex, type TransitIndex } from '../lib/transit-data'
import { countEvent } from '../lib/count'

export type LoadedFile = { name: string; loadedAt: number; rows: number; cardNumber: string | null; isSample: boolean }

/** The files of one ORCA card, switched on or off together. Files without a card number in their name share one group. */
export type CardGroup = { key: string; cardNumber: string | null; isSample: boolean; files: LoadedFile[]; rows: number; included: boolean }
const cardKeyOf = (file: Pick<LoadedFile, 'cardNumber' | 'isSample'>) => (file.isSample ? 'sample' : `card:${file.cardNumber ?? 'unknown'}`)
export type ActivityFilter = 'all' | ActivityKind
export type DatePreset = 'all' | 'last30' | 'last90' | 'last365' | 'thisYear'

export const DATE_PRESETS: Array<{ id: DatePreset; label: string }> = [
  { id: 'all', label: 'All time' },
  { id: 'last30', label: '30 days' },
  { id: 'last90', label: '3 months' },
  { id: 'last365', label: '12 months' },
  { id: 'thisYear', label: 'This year' },
]

export const ACTIVITY_LABELS: Record<ActivityFilter, string> = {
  all: 'All activity',
  boarding: 'Rides',
  transfer: 'Transfers',
  load: 'Card reloads',
  other: 'Other',
}

export type UnplacedLocation = { key: string; rawLocation: string; stopLabel: string; routeLabel: string; agency: string; count: number }

const SAMPLE_NAME = 'Sample-Activity.csv'

export const useSession = defineStore('session', () => {
  const transit = shallowRef<TransitIndex | null>(null)
  const transitError = ref<string | null>(null)
  const files = ref<LoadedFile[]>([])
  const events = shallowRef<OrcaEvent[]>([])
  const savedFiles = shallowRef<SavedFile[]>([])
  const manualPicks = ref<Record<string, string>>({})
  const loading = ref(false)
  const error = ref<string | null>(null)

  const startDate = ref('')
  const endDate = ref('')
  const agency = ref('all')
  const activity = ref<ActivityFilter>('all')

  async function init() {
    const [saved, picks] = await Promise.all([loadSavedFiles(), loadManualPicks()])
    savedFiles.value = saved
    manualPicks.value = picks
    loadTransitIndex()
      .then((index) => (transit.value = index))
      .catch(() => (transitError.value = "We couldn't load stop data, so rides can't be shown on the map right now. Everything else still works."))
  }

  // ---- Loading files ----

  /** Adds a file's rows and returns the name it was stored under (renamed if that name is taken). */
  function ingest(fileName: string, text: string, loadedAt: number, isSample = false) {
    let name = fileName
    for (let n = 2; files.value.some((file) => file.name === name); n += 1) name = fileName.replace(/(\.csv)?$/i, ` (${n})$1`)
    const parsed = parseOrcaCsv(text, name)
    if (!parsed.length) throw new OrcaCsvError(`${name} has no transactions in it.`)

    // Overlapping exports of the same card repeat rows; keep one copy of each (only within a card:
    // two people tapping the same bus at the same minute are two rides).
    const key = cardKeyOf({ cardNumber: cardNumberFromFileName(fileName), isSample })
    const sameCard = new Set(files.value.filter((file) => cardKeyOf(file) === key).map((file) => file.name))
    const seen = new Set(events.value.filter((event) => sameCard.has(event.sourceFile)).map(signature))
    const fresh = parsed.filter((event) => {
      const sig = signature(event)
      if (seen.has(sig)) return false
      seen.add(sig)
      return true
    })

    events.value = [...events.value, ...fresh].sort((a, b) => a.timestamp - b.timestamp)
    files.value = [...files.value, { name, loadedAt, rows: fresh.length, cardNumber: cardNumberFromFileName(fileName), isSample }]
    return name
  }

  /** Set when the visitor's own file replaced the sample (for a short "showing your rides" note). */
  const switchedFromSample = ref(false)

  async function addFiles(list: FileList | File[]) {
    error.value = null
    loading.value = true
    const problems: string[] = []
    // Your own file replaces the sample; it never mixes the fictional rider's rides into yours.
    const sample = files.value.some((file) => file.isSample) ? { events: events.value, files: files.value } : null
    if (sample) {
      events.value = events.value.filter((event) => !files.value.some((file) => file.isSample && file.name === event.sourceFile))
      files.value = files.value.filter((file) => !file.isSample)
    }
    try {
      for (const file of Array.from(list)) {
        try {
          const text = await file.text()
          const loadedAt = file.lastModified || Date.now()
          const name = ingest(file.name, text, loadedAt)
          savedFiles.value = [...savedFiles.value.filter((saved) => saved.name !== name), { name, text, loadedAt }]
        } catch (err) {
          problems.push(err instanceof OrcaCsvError ? err.message : `${file.name} couldn't be read.`)
        }
      }
      await saveFiles(savedFiles.value)
      if (sample && !files.value.length) {
        // None of the files could be read: keep showing the sample.
        events.value = sample.events
        files.value = sample.files
      } else if (sample) switchedFromSample.value = true
      if (files.value.some((file) => !file.isSample)) countEvent('opened-own-file')
      resetFilters()
    } finally {
      loading.value = false
      error.value = problems.length ? problems.join(' ') : null
    }
  }

  async function loadSample() {
    error.value = null
    loading.value = true
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}sample-activity.csv`)
      ingest(SAMPLE_NAME, await response.text(), Date.now(), true)
      countEvent('tried-sample')
      resetFilters()
    } catch {
      error.value = "The sample data couldn't be loaded."
    } finally {
      loading.value = false
    }
  }

  function restoreSaved() {
    error.value = null
    for (const saved of savedFiles.value) {
      try {
        ingest(saved.name, saved.text, saved.loadedAt)
      } catch {
        // A saved file that no longer parses is skipped.
      }
    }
    resetFilters()
  }

  async function removeFile(name: string) {
    events.value = events.value.filter((event) => event.sourceFile !== name)
    files.value = files.value.filter((file) => file.name !== name)
    savedFiles.value = savedFiles.value.filter((saved) => saved.name !== name)
    await saveFiles(savedFiles.value)
    resetFilters()
  }

  /** Close the current files. With `forget`, also delete them from this browser. */
  async function closeAll(forget: boolean) {
    events.value = []
    files.value = []
    if (forget) {
      savedFiles.value = []
      await saveFiles([])
    }
  }

  // ---- Placing rides on the map ----

  const matcher = computed(() => (transit.value ? createMatcher(transit.value) : null))

  const placements = computed(() => {
    const result = new Map<string, Placement>()
    const match = matcher.value
    for (const event of events.value) {
      const key = placementKey(event)
      if (result.has(key)) continue
      result.set(key, match ? match.place(event, manualPicks.value) : { stop: null, route: null, source: 'none', score: 0 })
    }
    return result
  })

  // ---- Cards: switch one off to leave its rides out without forgetting it ----

  const excludedCards = ref<string[]>(readListPreference('excluded-cards'))
  const cards = computed<CardGroup[]>(() => {
    const groups = new Map<string, CardGroup>()
    for (const file of files.value) {
      const key = cardKeyOf(file)
      const group = groups.get(key) ?? { key, cardNumber: file.cardNumber, isSample: file.isSample, files: [], rows: 0, included: !excludedCards.value.includes(key) }
      group.files.push(file)
      group.rows += file.rows
      groups.set(key, group)
    }
    return [...groups.values()]
  })
  const excludedFiles = computed(() => new Set(files.value.filter((file) => excludedCards.value.includes(cardKeyOf(file))).map((file) => file.name)))
  /** Events from the cards that are switched on: everything the views show comes from these. */
  const includedEvents = computed(() => (excludedFiles.value.size ? events.value.filter((event) => !excludedFiles.value.has(event.sourceFile)) : events.value))

  function setCardIncluded(key: string, included: boolean) {
    excludedCards.value = included ? excludedCards.value.filter((k) => k !== key) : [...new Set([...excludedCards.value, key])]
    writeListPreference('excluded-cards', excludedCards.value)
    resetFilters()
  }
  /** Remove a card's files from this session and this browser. */
  async function forgetCard(key: string) {
    const names = new Set(files.value.filter((file) => cardKeyOf(file) === key).map((file) => file.name))
    events.value = events.value.filter((event) => !names.has(event.sourceFile))
    files.value = files.value.filter((file) => !names.has(file.name))
    savedFiles.value = savedFiles.value.filter((saved) => !names.has(saved.name))
    excludedCards.value = excludedCards.value.filter((k) => k !== key)
    writeListPreference('excluded-cards', excludedCards.value)
    await saveFiles(savedFiles.value)
    resetFilters()
  }

  const rides = computed<Ride[]>(() => includedEvents.value.map((event) => toRide(event, placements.value.get(placementKey(event))!)))

  async function setManualPick(rawLocation: string, stopId: string | null) {
    const next = { ...manualPicks.value }
    const key = locationKey(rawLocation)
    if (stopId) next[key] = stopId
    else delete next[key]
    manualPicks.value = next
    await saveManualPicks(next)
  }

  // ---- Filters ----

  const firstDate = computed(() => includedEvents.value[0]?.dateKey ?? '')
  const lastDate = computed(() => includedEvents.value.at(-1)?.dateKey ?? '')
  const agencies = computed(() => [...new Set(includedEvents.value.map((event) => event.agency).filter(Boolean))].sort())

  function resetFilters() {
    chosenPreset.value = 'all'
    startDate.value = firstDate.value
    endDate.value = lastDate.value
    agency.value = 'all'
    activity.value = 'all'
  }

  function presetRange(preset: DatePreset): [string, string] {
    const end = lastDate.value
    if (preset === 'all' || !end) return [firstDate.value, end]
    const endDay = dateFromKey(end)
    const start =
      preset === 'thisYear'
        ? new Date(endDay.getFullYear(), 0, 1)
        : new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() - ({ last30: 29, last90: 89, last365: 364 }[preset] ?? 0))
    const startKey = dateKeyOf(start)
    return [startKey < firstDate.value ? firstDate.value : startKey, end]
  }

  /** The preset last picked, so the right chip stays lit when two presets cover the same dates. */
  const chosenPreset = ref<DatePreset>('all')

  function applyPreset(preset: DatePreset) {
    chosenPreset.value = preset
    ;[startDate.value, endDate.value] = presetRange(preset)
  }

  const matchesRange = (preset: DatePreset) => {
    const [start, end] = presetRange(preset)
    return start === startDate.value && end === endDate.value
  }

  const activePreset = computed<DatePreset | null>(() => {
    if (matchesRange(chosenPreset.value)) return chosenPreset.value
    return DATE_PRESETS.find(({ id }) => matchesRange(id))?.id ?? null
  })

  /**
   * Presets that would show exactly the same dates as "All time" are disabled, so tapping
   * one never looks like it did nothing (e.g. "12 months" when the file only covers 4 weeks).
   */
  const presetOptions = computed(() => {
    const days = daysInRange(firstDate.value, lastDate.value)
    const [allStart] = presetRange('all')
    return DATE_PRESETS.map((preset) => {
      const [start] = presetRange(preset.id)
      const disabled = preset.id !== 'all' && start === allStart
      return { ...preset, disabled, reason: disabled ? `Your trips only cover ${days} day${days === 1 ? '' : 's'}` : undefined }
    })
  })

  const filtersChanged = computed(
    () => startDate.value !== firstDate.value || endDate.value !== lastDate.value || agency.value !== 'all' || activity.value !== 'all',
  )

  const visibleRides = computed(() =>
    rides.value.filter(
      (ride) =>
        (!startDate.value || ride.dateKey >= startDate.value) &&
        (!endDate.value || ride.dateKey <= endDate.value) &&
        (agency.value === 'all' || ride.agency === agency.value) &&
        (activity.value === 'all' || ride.kind === activity.value),
    ),
  )

  /** Rides in view that name a stop we couldn't find, grouped by location string. */
  const unplaced = computed<UnplacedLocation[]>(() => {
    if (!transit.value) return []
    const groups = new Map<string, UnplacedLocation>()
    for (const ride of visibleRides.value) {
      if (!isRide(ride) || ride.locationKind !== 'stop' || ride.stop) continue
      const key = locationKey(ride.rawLocation)
      const group = groups.get(key)
      if (group) group.count += 1
      else groups.set(key, { key, rawLocation: ride.rawLocation, stopLabel: ride.stopLabel, routeLabel: ride.routeLabel, agency: ride.agency, count: 1 })
    }
    return [...groups.values()].sort((a, b) => b.count - a.count)
  })

  /** Rides in view where ORCA itself recorded no stop (e.g. "KCM Bus"). */
  const noStopRecorded = computed(() => visibleRides.value.filter((ride) => isRide(ride) && ride.locationKind !== 'stop').length)

  const hasData = computed(() => events.value.length > 0)
  /** Files are loaded but every card is switched off. */
  const allExcluded = computed(() => hasData.value && includedEvents.value.length === 0)
  /** Showing the built-in sample rider rather than the visitor's own file. */
  const isSample = computed(() => files.value.some((file) => file.isSample))

  return {
    cards,
    setCardIncluded,
    forgetCard,
    allExcluded,
    isSample,
    switchedFromSample,
    transit,
    transitError,
    files,
    events,
    savedFiles,
    manualPicks,
    loading,
    error,
    startDate,
    endDate,
    agency,
    activity,
    init,
    addFiles,
    loadSample,
    restoreSaved,
    removeFile,
    closeAll,
    rides,
    setManualPick,
    firstDate,
    lastDate,
    agencies,
    resetFilters,
    applyPreset,
    activePreset,
    presetOptions,
    filtersChanged,
    visibleRides,
    unplaced,
    noStopRecorded,
    hasData,
  }
})

function placementKey(event: OrcaEvent) {
  return `${event.agency}|${event.rawLocation}`
}

function signature(event: OrcaEvent) {
  return [event.dateKey, event.timeLabel, event.rawLocation, event.activity, event.amount, event.balance].join('|')
}
