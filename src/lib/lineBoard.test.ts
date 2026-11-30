import { describe, expect, it } from 'vitest'
import { HOLD_MS, LineBoard } from './lineBoard'

/** Ride a sequence of lines, one ride per second of wall time, returning the board and counts. */
function ride(board: LineBoard, sequence: string[], counts = new Map<string, number>(), start = 0) {
  sequence.forEach((key, i) => {
    counts.set(key, (counts.get(key) ?? 0) + 1)
    board.land(key, start + i, (start + i) * 1000, counts)
  })
  return counts
}

describe('line board', () => {
  it('fills rows in order and always gives the current line a row', () => {
    const board = new LineBoard(3)
    const counts = ride(board, ['a', 'b', 'c', 'd'])
    expect(board.keys).toContain('d')
    expect(board.keys).toHaveLength(3)
    expect(counts.get('d')).toBe(1)
  })

  it('keeps rows in place: a newcomer takes over the replaced line’s row', () => {
    const board = new LineBoard(3)
    ride(board, ['a', 'b', 'c'])
    const before = [...board.slots]
    ride(board, Array(10).fill('b'), undefined, 3)
    ride(board, ['d'], new Map([['a', 1], ['b', 11], ['c', 1]]), 13)
    const changed = board.slots.filter((key, i) => key !== before[i])
    expect(changed).toEqual(['d'])
    expect(board.slots.indexOf('b')).toBe(before.indexOf('b'))
  })

  it('replaces the line ridden longest ago that isn’t held', () => {
    const board = new LineBoard(3)
    const counts = ride(board, ['a', 'b', 'c', ...Array(9).fill('c'), 'b'])
    ride(board, ['d'], counts, 13)
    expect(board.keys).not.toContain('a')
    expect(board.keys).toEqual(expect.arrayContaining(['b', 'c', 'd']))
  })

  it('never replaces a kept line', () => {
    const board = new LineBoard(2)
    const counts = ride(board, ['a', 'b'])
    board.toggleKeep('a')
    ride(board, Array(10).fill('b'), counts, 2)
    ride(board, ['c'], counts, 12)
    expect(board.keys).toEqual(expect.arrayContaining(['a', 'c']))
    expect(board.toggleKeep('c')).toBe(false) // at most size − 1 kept
  })

  it('brings a frequent line back once it leads an idle board line by 3 rides', () => {
    const board = new LineBoard(2)
    const counts = new Map([['commute', 10]])
    ride(board, ['x', 'y'], counts)
    // Both x and y go idle (more than 8 rides and HOLD_MS ago); the commute line, off the board, leads by 9.
    ride(board, Array(9).fill('y'), counts, 2)
    board.land('y', 20, 20_000 + HOLD_MS, counts)
    expect(board.keys).toContain('commute')
  })

  it('settles to a given set at the end, keeping rows where they are', () => {
    const board = new LineBoard(3)
    ride(board, ['a', 'b', 'c'])
    const bRow = board.slots.indexOf('b')
    board.settle(['b', 'd', 'e'])
    expect(board.slots[bRow]).toBe('b')
    expect(board.keys.sort()).toEqual(['b', 'd', 'e'])
  })

  it('shrinks without dropping the current line', () => {
    const board = new LineBoard(4)
    const counts = ride(board, ['a', 'b', 'c', 'd'])
    board.resize(2, counts, 'd')
    expect(board.keys).toHaveLength(2)
    expect(board.keys).toContain('d')
  })
})
