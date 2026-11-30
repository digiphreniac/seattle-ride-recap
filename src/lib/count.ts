/**
 * Anonymous visit counts with GoatCounter (the script tag in index.html): no cookies, nothing about
 * the visitor's rides or file. It counts page views, tab switches (the tabs live in the URL hash, which
 * GoatCounter ignores on its own) and two events: trying the sample, and opening your own file.
 * Does nothing when the script hasn't loaded (blocked, offline, tests).
 */
type GoatCounter = { count?: (vars: { path: string; title?: string; event?: boolean }) => void }

const goat = () => (globalThis as { goatcounter?: GoatCounter }).goatcounter

export function countTab(tab: string) {
  goat()?.count?.({ path: `/${tab}`, title: tab })
}

export function countEvent(name: 'tried-sample' | 'opened-own-file') {
  goat()?.count?.({ path: name, event: true })
}
