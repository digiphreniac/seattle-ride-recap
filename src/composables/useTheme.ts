import { readonly, ref } from 'vue'

/**
 * Light or dark always follows the device setting; there's no in-app toggle.
 * public/theme-init.js applies the right class before the app loads (no flash); this keeps it
 * in sync if the setting changes while the page is open, and exposes it to the map and charts.
 */
const query = matchMedia('(prefers-color-scheme: dark)')
const isDark = ref(query.matches)

function apply(dark: boolean) {
  isDark.value = dark
  document.documentElement.classList.toggle('dark', dark)
}

apply(query.matches)
query.addEventListener('change', (event) => apply(event.matches))
// Some browsers miss the change event (for example when the setting flips while the tab is in
// the background), so also re-check whenever the page comes back into view.
const recheck = () => query.matches !== isDark.value && apply(query.matches)
window.addEventListener('focus', recheck)
document.addEventListener('visibilitychange', recheck)

/** Shared, read-only light/dark state for the map and charts. */
export function useTheme() {
  return { isDark: readonly(isDark) }
}
