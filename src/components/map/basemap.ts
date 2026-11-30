import type { Map as MapLibreMap } from 'maplibre-gl'
import { drawFocus2 } from '../../lib/nowTarget'

/**
 * Quiet the basemap so the rider's own marks are the loudest thing on it: roads and land use fade,
 * clutter is hidden, and labels stay readable (riders orient by street names). Existing opacity
 * values are multiplied, not replaced. Run on every style load (including theme switches).
 */
export function muteBasemap(map: MapLibreMap, dark: boolean) {
  const shapes = dark ? 0.5 : 0.6
  const labels = 0.8
  for (const layer of map.getStyle().layers ?? []) {
    const id = layer.id
    if (/poi|housenumber|airport|shield|oneway/i.test(id)) {
      map.setLayoutProperty(id, 'visibility', 'none')
    } else if (layer.type === 'line' && /highway|road|aeroway|railway|tunnel|bridge|path|pier/i.test(id)) {
      scale(map, id, 'line-opacity', shapes)
    } else if (layer.type === 'fill' && /landuse|landcover|park|building|aeroway|road_area/i.test(id)) {
      scale(map, id, 'fill-opacity', shapes)
    } else if (layer.type === 'symbol') {
      scale(map, id, 'text-opacity', labels)
    }
  }
}

type Value = number | unknown[] | undefined

function scale(map: MapLibreMap, layer: string, property: string, factor: number) {
  const current = map.getPaintProperty(layer, property as never) as Value
  const next = multiply(current, factor)
  if (next !== null) map.setPaintProperty(layer, property as never, next as never)
}

/** Multiply an opacity value; zoom curves are scaled stop by stop. Returns null if it can't. */
function multiply(value: Value, factor: number): Value | null {
  if (value == null) return factor
  if (typeof value === 'number') return value * factor
  if (Array.isArray(value) && (value[0] === 'interpolate' || value[0] === 'step')) {
    const out = [...value]
    // ['interpolate', type, input, stop, out, …] → outputs from index 4; ['step', input, out0, stop, out, …] → from 2.
    for (let i = value[0] === 'step' ? 2 : 4; i < out.length; i += 2) {
      if (typeof out[i] === 'number') out[i] = (out[i] as number) * factor
      else return null
    }
    return out
  }
  return null
}

/** Route bullet images (signed-distance fields, tinted per route): a circle for rail, a rounded square for buses. */
export function addBulletImages(map: MapLibreMap) {
  const size = 48
  for (const [name, round] of [['bullet-rail', true], ['bullet-bus', false]] as const) {
    if (map.hasImage(name)) continue
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#000'
    ctx.beginPath()
    if (round) ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2)
    else ctx.roundRect(2, 2, size - 4, size - 4, 10)
    ctx.fill()
    map.addImage(name, ctx.getImageData(0, 0, size, size), { sdf: true, pixelRatio: 2 })
  }
}

/**
 * Replay's "now" marks, drawn per theme (each has a page-colored cut-out):
 *  - now-reticle: Tabler's focus-2 icon (a ring with four ticks) in ink, a shape no data uses
 *  - now-plate: a dark ink plate behind the current stop's name (stretched to fit the text)
 */
export function addNowImages(map: MapLibreMap, ink: string, page: string) {
  const ratio = 2
  for (const name of ['now-reticle', 'now-plate']) if (map.hasImage(name)) map.removeImage(name)

  const half = 25
  const reticle = document.createElement('canvas')
  reticle.width = reticle.height = half * 2 * ratio
  const r = reticle.getContext('2d')!
  r.scale(ratio, ratio)
  // Tabler's focus-2 at 45 px (ring radius ~13 px), ink over a page-colored halo.
  drawFocus2(r, half, half, 45, page, 6)
  drawFocus2(r, half, half, 45, ink, 2)
  map.addImage('now-reticle', r.getImageData(0, 0, reticle.width, reticle.height), { pixelRatio: ratio })

  const size = 10
  const plate = document.createElement('canvas')
  plate.width = plate.height = size * ratio
  const p = plate.getContext('2d')!
  p.scale(ratio, ratio)
  p.fillStyle = page
  p.beginPath()
  p.roundRect(0, 0, size, size, 3)
  p.fill()
  p.fillStyle = ink
  p.beginPath()
  p.roundRect(1, 1, size - 2, size - 2, 2)
  p.fill()
  // Nine-slice: the corners keep their shape while the middle stretches to fit the name.
  const s = (n: number) => n * ratio
  map.addImage('now-plate', p.getImageData(0, 0, plate.width, plate.height), {
    pixelRatio: ratio,
    stretchX: [[s(3), s(7)]],
    stretchY: [[s(3), s(7)]],
    content: [s(3), s(3), s(7), s(7)],
  })
}
