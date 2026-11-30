import { ref } from 'vue'

export type TabId = 'overview' | 'replay' | 'patterns' | 'trips'

export const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'replay', label: 'Replay' },
  { id: 'patterns', label: 'Patterns' },
  { id: 'trips', label: 'Trips' },
]

const fromHash = (): TabId => {
  const id = location.hash.replace(/^#\/?/, '')
  return TABS.some((tab) => tab.id === id) ? (id as TabId) : 'overview'
}

const tab = ref<TabId>(fromHash())
window.addEventListener('hashchange', () => (tab.value = fromHash()))

/** The current tab, kept in the URL hash so back/forward and bookmarks work. */
export function useTab() {
  function go(id: TabId) {
    if (id === tab.value) return
    history.pushState(null, '', `#/${id}`)
    tab.value = id
    window.scrollTo({ top: 0 })
  }
  return { tab, go }
}
