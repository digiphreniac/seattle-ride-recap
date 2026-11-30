import { readonly, ref } from 'vue'

/**
 * The device's "Reduce motion" accessibility setting (iOS, macOS, Windows, Android). When it's on,
 * replay skips the flashing stop rings, and charts and the map change without animating.
 */
const query = matchMedia('(prefers-reduced-motion: reduce)')
const reduced = ref(query.matches)
const listeners = new Set<(value: boolean) => void>()

query.addEventListener('change', (event) => {
  reduced.value = event.matches
  listeners.forEach((listener) => listener(event.matches))
})

export function useReducedMotion() {
  return readonly(reduced)
}

/** For non-Vue code (Chart.js defaults): runs now and whenever the setting changes. */
export function onReducedMotionChange(listener: (value: boolean) => void) {
  listeners.add(listener)
  listener(query.matches)
}
