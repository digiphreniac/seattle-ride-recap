import { isRide } from './stats'
import { planFollowCamera } from './followCamera'
import { RING_S, type LngLat, type Schedule } from './replaySchedule'
import { mockMap } from '../test/mockMap'

/** Limits while a stop rings: pan (screen widths/s), zoom (levels/s), and the stop's place on screen. */
export const RING_PAN_MAX = 0.1
export const RING_ZOOM_MAX = 0.2
export const RING_SAFE = 0.1

/** Measure the follow camera over a schedule: every ring's calm, and each move's peaks. */
export function checkFollowCamera(schedule: Schedule) {
  const map = mockMap()
  const path = planFollowCamera(schedule, map.frame, map.widthsBetween)!
  const dt = 1 / 60
  const speed = (t: number) => {
    const a = path.at(t - dt / 2)
    const b = path.at(t + dt / 2)
    return { pan: map.widthsBetween(a, b) / dt, zoom: Math.abs(b.zoom - a.zoom) / dt }
  }
  const rings = schedule.beats.flatMap((beat) =>
    beat.rides.flatMap((ride) => {
      if (!isRide(ride) || !ride.stop) return []
      const stop: LngLat = [ride.stop.lon, ride.stop.lat]
      let pan = 0
      let zoom = 0
      let edge = 1
      for (let k = 0; k <= 20; k += 1) {
        const t = beat.realStart + (RING_S * k) / 20
        const v = speed(t)
        const s = map.screen(path.at(t), stop)
        pan = Math.max(pan, v.pan)
        zoom = Math.max(zoom, v.zoom)
        edge = Math.min(edge, s.x, 1 - s.x, s.y, 1 - s.y)
      }
      const calm = pan <= RING_PAN_MAX && zoom <= RING_ZOOM_MAX && edge >= RING_SAFE
      return [{ timestamp: ride.timestamp, stop: ride.stop.name, beat: beat.index, pan, zoom, edge, calm }]
    }),
  )
  const moves = path.moves.map((move) => {
    let pan = 0
    let zoom = 0
    let accel = 0
    let previous = speed(move.start).pan
    for (let t = move.start; t <= move.end; t += dt) {
      const v = speed(t)
      pan = Math.max(pan, v.pan)
      zoom = Math.max(zoom, v.zoom)
      accel = Math.max(accel, Math.abs(v.pan - previous) / dt)
      previous = v.pan
    }
    return { ...move, seconds: move.end - move.start, pan, zoom, accel }
  })
  const gaps = moves.slice(1).map((move, i) => move.start - moves[i].end)
  return { rings, moves, gaps, total: schedule.total }
}
