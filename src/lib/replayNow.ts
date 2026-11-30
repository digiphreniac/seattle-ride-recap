/**
 * The ride that just landed in Replay: one shared "now" that both the Map and the Lines view draw.
 * Replay sets it as each ride lands, whichever view is showing, so switching views mid-replay never
 * shows a stale "now". `id` increases with every ride, so a view can restart its arrival animation.
 */
export type ReplayNow = {
  id: number
  routeKey: string | null
  stopId: string | null
  stopName: string | null
  /** First ride ever at this stop. */
  firstVisit: boolean
  /** Fast taps (more than 3 a second): no animation, no extras. */
  rain: boolean
  /** Show the stop's name plate (Auto or slower than 1 hr/s, and the rider's setting). */
  plate: boolean
}
