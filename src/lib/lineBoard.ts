/**
 * Which lines hold a row on Replay's Lines board (a fixed number of rows, no scrolling).
 *
 * Rows behave like a cache: a line keeps its row, and a newcomer takes over the row of the line it
 * replaces, in place, so rows never shuffle during playback. Rules:
 *  - the current ride's line always gets a row
 *  - a line is "held" for HOLD_RIDES rides after it was last ridden, and at least HOLD_MS of real time
 *    (so fast speeds don't churn)
 *  - to make room, replace the line ridden longest ago that isn't held or kept (fewest rides on a tie);
 *    if every line is held, the one ridden longest ago that isn't kept
 *  - a line off the board wins a row back once it leads an unheld board line by SWAP_LEAD rides
 *    (commute lines come back), at most one such swap every SWAP_GAP_MS
 *  - kept lines are never replaced; at most size − 1 can be kept, so the current line always fits
 */

export const HOLD_RIDES = 8
export const HOLD_MS = 2500
export const SWAP_LEAD = 3
export const SWAP_GAP_MS = 600

export class LineBoard {
  /** One entry per row; null = empty. */
  slots: Array<string | null> = []
  readonly kept = new Set<string>()
  private lastRide = new Map<string, number>()
  private lastWall = new Map<string, number>()
  private lastSwap = -Infinity

  constructor(size: number) {
    this.slots = Array(size).fill(null)
  }

  get keys() {
    return this.slots.filter((key): key is string => key != null)
  }

  /** Change the number of rows, dropping the least useful lines (never the current or kept ones). */
  resize(size: number, counts: Map<string, number>, current: string | null) {
    const keys = this.keys
    while (keys.length > size) {
      const victim = this.victim(keys, counts, current, Infinity, Infinity, true)
      keys.splice(keys.indexOf(victim!), 1)
    }
    this.slots = [...keys, ...Array(Math.max(0, size - keys.length)).fill(null)]
    this.fill(counts)
  }

  /** A ride lands on `key` (the `ride`-th ride, at wall-clock `wall` ms). */
  land(key: string, ride: number, wall: number, counts: Map<string, number>) {
    this.lastRide.set(key, ride)
    this.lastWall.set(key, wall)
    if (!this.slots.includes(key)) this.place(key, counts, ride, wall)
    this.swapForFrequency(counts, ride, wall, key)
  }

  /** Fill empty rows with the most-ridden lines not shown. */
  fill(counts: Map<string, number>) {
    for (const key of [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!)) {
      const empty = this.slots.indexOf(null)
      if (empty < 0) return
      if (!this.slots.includes(key)) this.slots[empty] = key
    }
  }

  /** Show exactly these lines (e.g. the most-ridden at the end of a replay), keeping rows where they are. */
  settle(keys: string[]) {
    const wanted = [...this.kept, ...keys.filter((key) => !this.kept.has(key))].slice(0, this.slots.length)
    const slots = this.slots.map((key) => (key && wanted.includes(key) ? key : null))
    for (const key of wanted) {
      if (slots.includes(key)) continue
      const empty = slots.indexOf(null)
      if (empty >= 0) slots[empty] = key
    }
    this.slots = slots
  }

  toggleKeep(key: string) {
    if (this.kept.has(key)) this.kept.delete(key)
    else if (this.kept.size < this.slots.length - 1) this.kept.add(key)
    return this.kept.has(key)
  }

  reset() {
    this.slots = this.slots.map(() => null)
    this.lastRide.clear()
    this.lastWall.clear()
    this.lastSwap = -Infinity
  }

  private held(key: string, ride: number, wall: number) {
    return ride - (this.lastRide.get(key) ?? -Infinity) < HOLD_RIDES || wall - (this.lastWall.get(key) ?? -Infinity) < HOLD_MS
  }

  /** The row to give up: unheld and not kept, ridden longest ago (fewest rides on a tie). */
  private victim(keys: string[], counts: Map<string, number>, protect: string | null, ride: number, wall: number, ignoreHold = false) {
    const candidates = keys.filter((key) => key !== protect && !this.kept.has(key))
    const unheld = ignoreHold ? candidates : candidates.filter((key) => !this.held(key, ride, wall))
    const pool = unheld.length ? unheld : candidates
    return pool.sort(
      (a, b) => (this.lastRide.get(a) ?? -1) - (this.lastRide.get(b) ?? -1) || (counts.get(a) ?? 0) - (counts.get(b) ?? 0),
    )[0]
  }

  private place(key: string, counts: Map<string, number>, ride: number, wall: number) {
    const empty = this.slots.indexOf(null)
    if (empty >= 0) {
      this.slots[empty] = key
      return
    }
    const victim = this.victim(this.keys, counts, key, ride, wall)
    if (victim != null) this.slots[this.slots.indexOf(victim)] = key
  }

  private swapForFrequency(counts: Map<string, number>, ride: number, wall: number, current: string) {
    if (wall - this.lastSwap < SWAP_GAP_MS) return
    const off = [...counts.keys()].filter((key) => !this.slots.includes(key)).sort((a, b) => counts.get(b)! - counts.get(a)!)[0]
    if (!off) return
    const weakest = this.keys
      .filter((key) => key !== current && !this.kept.has(key) && !this.held(key, ride, wall))
      .sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0))[0]
    if (weakest && (counts.get(off) ?? 0) >= (counts.get(weakest) ?? 0) + SWAP_LEAD) {
      this.slots[this.slots.indexOf(weakest)] = off
      this.lastSwap = wall
    }
  }
}
