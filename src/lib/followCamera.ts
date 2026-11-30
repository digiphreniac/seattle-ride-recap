import { ARC_MIN_S, arcFor, cameraTimeline, type Camera, type CameraMove } from './cameraPath'
import { moveWindow, shotArea, ZOOM_MAX, type LngLat, type Schedule } from './replaySchedule'

/** A rest-to-rest ease peaks at 1.875× its average speed. */
const EASE_PEAK_SPEED = 1.875

/**
 * Turn a schedule's planned shots into the follow camera's timeline for a particular map.
 * `frame` fits points into the map's view; `widthsBetween` measures a hop in screen widths. Kept
 * free of the map itself so tests can run it against real card data.
 */
export function planFollowCamera(
  schedule: Schedule,
  frame: (points: LngLat[]) => Camera | null,
  widthsBetween: (a: Camera, b: Camera) => number,
) {
  const beats = schedule.beats
  const opening = beats.find((b) => b.sceneFrame?.length)
  const first = opening?.sceneFrame ? frame(shotArea(opening.sceneFrame)) : null
  if (!first) return null
  const moves: CameraMove[] = []
  let previous = first
  for (const beat of beats) {
    const window = moveWindow(beat)
    const camera = window && beat.frame ? frame(shotArea(beat.frame)) : null
    if (!window || !camera) continue
    const seconds = window.end - window.start
    // Long hops arc out, but only as deep as the move can take at a calm zoom speed.
    const budget = ((ZOOM_MAX * seconds) / EASE_PEAK_SPEED - Math.abs(camera.zoom - previous.zoom)) / 2
    const arc = seconds >= ARC_MIN_S ? Math.min(arcFor(widthsBetween(previous, camera)), Math.max(0, budget)) : 0
    moves.push({ start: window.start, end: window.end, from: previous, to: camera, arc })
    previous = camera
  }
  return cameraTimeline(first, moves)
}
