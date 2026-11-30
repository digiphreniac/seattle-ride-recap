/** A map camera: center and zoom. */
export type Camera = { lng: number; lat: number; zoom: number }

/** Ease-in-out with zero velocity and acceleration at both ends (camera moves). */
export const smoother = (u: number) => u * u * u * (u * (6 * u - 15) + 10)
/** Ease-out, for moves that start while the camera may already be moving (retargets, jumps). */
export const easeOut = (u: number) => 1 - (1 - u) ** 3

/**
 * Long hops arc out and back in, like flyTo: zoom out by up to ARC_MAX levels mid-flight, only for
 * hops of more than ARC_MIN_D screen widths that have at least ARC_MIN_S to do it calmly.
 */
export const ARC_GAIN = 0.8
export const ARC_MAX = 1.2
export const ARC_MIN_D = 2
export const ARC_MIN_S = 2.5

/** How far to zoom out mid-flight for a hop of `widths` screen widths. */
export function arcFor(widths: number) {
  return widths > ARC_MIN_D ? Math.min(ARC_MAX, Math.max(0, ARC_GAIN * Math.log2(widths))) : 0
}

const toMercator = (lng: number, lat: number) => {
  const sin = Math.sin((lat * Math.PI) / 180)
  return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) }
}

const fromMercator = (x: number, y: number) => ({
  lng: x * 360 - 180,
  lat: (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90,
})

/** The camera at progress `s` (0–1, already eased) from `from` to `to`, with an optional zoom-out arc. */
export function cameraAt(from: Camera, to: Camera, s: number, arc = 0): Camera {
  const a = toMercator(from.lng, from.lat)
  const b = toMercator(to.lng, to.lat)
  const { lng, lat } = fromMercator(a.x + (b.x - a.x) * s, a.y + (b.y - a.y) * s)
  return { lng, lat, zoom: from.zoom + (to.zoom - from.zoom) * s - arc * Math.sin(Math.PI * s) }
}

/**
 * A planned camera move at time `u` (0–1): eased from rest to rest, with the pan tied to the zoom so
 * the view travels while it's wide. Zooming out, the center moves mostly late (once there's room);
 * zooming in, mostly early (before closing in). The center's progress follows the change in view
 * width (2^-zoom), blended toward the plain ease for small zoom changes.
 */
export function moveAt(from: Camera, to: Camera, u: number, arc = 0): Camera {
  const e = smoother(Math.min(1, Math.max(0, u)))
  const dz = to.zoom - from.zoom
  const zoom = from.zoom + dz * e
  let progress = e
  if (Math.abs(dz) > 1e-3) {
    const w0 = 2 ** -from.zoom
    const w1 = 2 ** -to.zoom
    const coupled = (2 ** -zoom - w0) / (w1 - w0)
    progress = e + Math.min(1, Math.abs(dz) / 0.5) * (coupled - e)
  }
  const at = cameraAt(from, to, progress)
  return { lng: at.lng, lat: at.lat, zoom: zoom - arc * Math.sin(Math.PI * e) }
}

export type CameraMove = { start: number; end: number; from: Camera; to: Camera; arc: number }

/**
 * The follow camera over a whole replay: still between moves, eased through each one. Moves never
 * overlap (each belongs to the gap between two rides), so every ride rings with the camera at rest
 * or barely moving.
 */
export function cameraTimeline(first: Camera, moves: CameraMove[]) {
  const sorted = [...moves].sort((a, b) => a.start - b.start)
  /** The camera at schedule time `t`. */
  function at(t: number): Camera {
    let lo = 0
    let hi = sorted.length - 1
    let found = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (sorted[mid].start <= t) {
        found = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    if (found < 0) return first
    const move = sorted[found]
    if (t >= move.end) return move.to
    return moveAt(move.from, move.to, (t - move.start) / (move.end - move.start), move.arc)
  }
  /** Each planned view and when the camera starts heading there (for Reduce motion's cuts). */
  const views = [{ t: 0, camera: first }, ...sorted.map((move) => ({ t: move.start, camera: move.to }))]
  return { at, views, moves: sorted }
}
