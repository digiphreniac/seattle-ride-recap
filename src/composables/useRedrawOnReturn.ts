import { onActivated, ref } from 'vue'

/**
 * Tabs are kept alive while hidden, and Chart.js can measure a hidden canvas as zero-sized in
 * some browsers, leaving blank charts when you come back. Use the returned value as a `:key` on
 * chart containers so they're rebuilt fresh each time the tab is shown again.
 */
export function useRedrawOnReturn() {
  const key = ref(0)
  let first = true
  onActivated(() => {
    if (first) first = false
    else key.value += 1
  })
  return key
}
