import type { Camera } from '../lib/cameraPath'
import type { LngLat } from '../lib/replaySchedule'

/**
 * A stand-in for RideMap's camera helpers (same padding and zoom limits as cameraFor), so the follow
 * camera can be checked without a browser.
 */
export function mockMap(width = 972, height = 480) {
  const pad = { top: 48, right: 24, bottom: 24, left: 24 }
  const merc = (lng: number, lat: number) => {
    const s = Math.sin((lat * Math.PI) / 180)
    return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) }
  }
  const unmerc = (x: number, y: number) => ({ lng: x * 360 - 180, lat: (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90 })

  function frame(points: LngLat[]): Camera {
    const ms = points.map(([lng, lat]) => merc(lng, lat))
    const [x0, x1] = [Math.min(...ms.map((m) => m.x)), Math.max(...ms.map((m) => m.x))]
    const [y0, y1] = [Math.min(...ms.map((m) => m.y)), Math.max(...ms.map((m) => m.y))]
    const fit = Math.log2(Math.min((width - pad.left - pad.right) / ((x1 - x0) * 512 || 1e-9), (height - pad.top - pad.bottom) / ((y1 - y0) * 512 || 1e-9)))
    const zoom = Math.min(13.5, Math.max(8, fit))
    const world = 512 * 2 ** zoom
    return { ...unmerc((x0 + x1) / 2, (y0 + y1) / 2 - (pad.top - pad.bottom) / 2 / world), zoom }
  }
  function widthsBetween(a: Camera, b: Camera) {
    const pa = merc(a.lng, a.lat)
    const pb = merc(b.lng, b.lat)
    return (Math.hypot(pb.x - pa.x, pb.y - pa.y) * 512 * 2 ** a.zoom) / width
  }
  /** Where a point sits on screen, 0–1 across and down. */
  function screen(camera: Camera, [lng, lat]: LngLat) {
    const c = merc(camera.lng, camera.lat)
    const p = merc(lng, lat)
    const world = 512 * 2 ** camera.zoom
    return { x: 0.5 + ((p.x - c.x) * world) / width, y: 0.5 + ((p.y - c.y) * world) / height }
  }
  return { frame, widthsBetween, screen }
}
