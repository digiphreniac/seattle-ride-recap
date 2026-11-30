/**
 * Tabler Icons' focus-2 (MIT, https://tabler.io/icons/icon/focus-2), the "now" mark Replay puts on the
 * current stop. Path data copied from @tabler/icons so the map can draw it on a canvas; the Lines view
 * uses the IconFocus2 component itself (components/ui/NowTarget.vue).
 */
export const FOCUS_2 = {
  /** Filled. */
  dot: 'M11.5 12a.5 .5 0 1 0 1 0a.5 .5 0 1 0 -1 0',
  /** Stroked. */
  strokes: ['M5 12a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', 'M12 3l0 2', 'M3 12l2 0', 'M12 19l0 2', 'M19 12l2 0'],
}

/** Draw focus-2 centred at (cx, cy), `size` px across, with an ink stroke `weight` px wide. */
export function drawFocus2(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string, weight: number) {
  const scale = size / 24
  ctx.save()
  ctx.translate(cx - size / 2, cy - size / 2)
  ctx.scale(scale, scale)
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = weight / scale
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const d of FOCUS_2.strokes) ctx.stroke(new Path2D(d))
  ctx.fill(new Path2D(FOCUS_2.dot))
  ctx.restore()
}
