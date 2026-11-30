import { createStore, del, get, set } from 'idb-keyval'

/**
 * Everything is stored in this browser only (IndexedDB). Nothing is ever uploaded.
 * Every call swallows errors, because storage can be unavailable (private windows, blocked site data).
 */

export type SavedFile = { name: string; text: string; loadedAt: number }

// The store keeps its original name so files people already saved stay put.
const store = createStore('orca-insights', 'kv')
const FILES_KEY = 'files'
const PICKS_KEY = 'manual-picks'

export async function loadSavedFiles(): Promise<SavedFile[]> {
  try {
    return (await get<SavedFile[]>(FILES_KEY, store)) ?? []
  } catch {
    return []
  }
}

export async function saveFiles(files: SavedFile[]) {
  try {
    if (files.length) await set(FILES_KEY, files, store)
    else await del(FILES_KEY, store)
  } catch {
    // Storage unavailable; the session still works, it just won't be remembered.
  }
}

/** Stops the user picked by hand for locations we couldn't place, keyed by locationKey(). */
export async function loadManualPicks(): Promise<Record<string, string>> {
  try {
    return (await get<Record<string, string>>(PICKS_KEY, store)) ?? {}
  } catch {
    return {}
  }
}

export async function saveManualPicks(picks: Record<string, string>) {
  try {
    await set(PICKS_KEY, picks, store)
  } catch {
    // Ignore.
  }
}

export function readPreference<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const value = localStorage.getItem(`orca:${key}`) as T | null
    return value && allowed.includes(value) ? value : fallback
  } catch {
    return fallback
  }
}

export function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(`orca:${key}`, value)
  } catch {
    // Ignore.
  }
}

/** A remembered list of strings (e.g. the cards switched off), or [] if none or unreadable. */
export function readListPreference(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(`orca:${key}`) ?? '[]')
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export function writeListPreference(key: string, value: string[]) {
  writePreference(key, JSON.stringify(value))
}
