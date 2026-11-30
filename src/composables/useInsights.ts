import { computed, effectScope } from 'vue'
import { bulletFor } from '../lib/bullets'
import { byHour, connections, passSavings, routeTotals, stopTotals, summarize } from '../lib/stats'
import { useSession } from '../stores/session'

function build() {
  const session = useSession()
  const rides = computed(() => session.visibleRides)
  const summary = computed(() => summarize(rides.value, session.startDate, session.endDate))
  const routes = computed(() => routeTotals(rides.value))
  const stops = computed(() => stopTotals(rides.value))
  const transfers = computed(() => connections(rides.value))
  const savings = computed(() => passSavings(rides.value))
  const hours = computed(() => byHour(rides.value))

  /** The "your line" sign: most-ridden route, the stop you use most on it, and your usual hour. */
  const headline = computed(() => {
    const top = routes.value[0]
    if (!top) return null
    const stop = stops.value.find((item) => item.routes.some((route) => route.key === top.key))
    const peak = hours.value.indexOf(Math.max(...hours.value))
    return { route: top, bullet: bulletFor(top.route, top.label, top.color), stop: stop?.stop.name ?? null, peakHour: peak }
  })

  return { rides, summary, routes, stops, transfers, savings, hours, headline }
}

let shared: ReturnType<typeof build> | undefined

/** Stats for the rides currently in view. Computed once and shared by every tab. */
export function useInsights() {
  shared ??= effectScope(true).run(build)!
  return shared
}
