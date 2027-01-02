// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** A book in each of the ways exchanges tell one. */
import { describe, expect, it } from 'bun:test'
import { BookKeeper, significant } from '../core/book'
import type { BookNews } from '../format'
import type { Book, Level } from '../types'

const whole = (seq?: number): BookNews => ({
  whole: true,
  bids: [
    [99, 1],
    [100, 2],
    [98, 3],
  ],
  asks: [
    [102, 1],
    [101, 2],
  ],
  seq,
  ts: 1,
})
const bid = (price: number, size: number, more: Partial<BookNews> = {}) => ({
  bids: [[price, size]] as BookNews['bids'],
  asks: [],
  ...more,
})
const prices = (keeper: BookKeeper) => {
  const { bids, asks } = keeper.top(10)
  return [bids.map(([p]) => p), asks.map(([p]) => p)]
}

describe('a book', () => {
  it('has the best first, whatever order they came in', () => {
    const keeper = new BookKeeper()
    expect(keeper.take(whole())).toBe('in')
    expect(prices(keeper)).toEqual([
      [100, 99, 98],
      [101, 102],
    ])
  })

  it('takes repeated prices in arrival order, even when the worst came first', () => {
    const keeper = new BookKeeper()
    const bids: Array<Level> = [
      [90, 1],
      [91, 2],
      [91, 4],
      [92, 0],
      [93, 1],
    ]
    const asks: Array<Level> = [
      [100, 1],
      [99, 2],
      [99, 0],
      [98, 3],
    ]
    keeper.take({ whole: true, bids, asks })
    expect(keeper.top(10).bids).toEqual([
      [93, 1],
      [91, 4],
      [90, 1],
    ])
    expect(keeper.top(10).asks).toEqual([
      [98, 3],
      [100, 1],
    ])
  })

  it('keeps neighbouring prices distinct when both best prices change', () => {
    const keeper = new BookKeeper()
    const next = 1 + Number.EPSILON
    const above = next + Number.EPSILON
    const last = above + Number.EPSILON
    keeper.take({ whole: true, bids: [[1, 2]], asks: [[last, 3]] })
    keeper.take({
      bids: [
        [next, 4],
        [next, 5],
      ],
      asks: [
        [above, 6],
        [above, 7],
      ],
    })
    const before = keeper.top(2)
    keeper.take({ bids: [[next, 0]], asks: [[above, 0]] })
    expect(prices(keeper)).toEqual([[1], [last]])
    expect(before.bids).toEqual([
      [next, 5],
      [1, 2],
    ])
    expect(before.asks).toEqual([
      [above, 7],
      [last, 3],
    ])
  })

  it('adds, changes and takes away', () => {
    const keeper = new BookKeeper()
    keeper.take(whole())
    keeper.take(bid(99.5, 7))
    keeper.take(bid(100, 5))
    keeper.take(bid(98, 0))
    keeper.take(bid(97, 0))
    expect(keeper.top(10).bids).toEqual([
      [100, 5],
      [99.5, 7],
      [99, 1],
    ])
  })

  it('keeps a very long one right, whatever part of it changes', () => {
    const keeper = new BookKeeper()
    const bids = new Map<number, number>()
    const asks = new Map<number, number>()
    for (let i = 0; i < 5_000; i++) {
      bids.set(10_000 - i, 1 + (i % 7))
      asks.set(10_001 + i, 1 + (i % 5))
    }
    keeper.take({ whole: true, bids: [...bids], asks: [...asks] })
    // Always the same numbers, so that a failure is the same one again.
    let seed = 7
    const next = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % below
    }
    const some = (side: Map<number, number>, from: number, way: 1 | -1) =>
      Array.from({ length: 1 + next(40) }, (): Level => {
        // Most of it near the best price, some of it far behind, and some twice.
        const far = next(5) === 0 ? 6_000 : 700
        const price = from + (way * next(far * 2)) / 2
        const size = next(3) === 0 ? 0 : 1 + next(9)
        if (size === 0) side.delete(price)
        else side.set(price, size)
        return [price, size]
      })
    for (let round = 0; round < 200; round++) {
      keeper.take({
        whole: false,
        bids: some(bids, 10_000, -1),
        asks: some(asks, 10_001, 1),
      })
    }
    const book = keeper.top(Infinity)
    expect(book.bids).toEqual([...bids].sort(([a], [b]) => b - a))
    expect(book.asks).toEqual([...asks].sort(([a], [b]) => a - b))
  })

  it('can replace a deep book without changing its earlier views', () => {
    const keeper = new BookKeeper()
    const rows = (depth: number, step: number, size: number) =>
      Array.from({ length: depth }, (_, i): Level => [
        5_000 + step * (i + 1),
        size,
      ])
    const history: Array<Book> = []
    const depths = [2_000, 2_000, 1_999, 1_500, 2_500, 0, 100, 1_200]
    for (const [ts, depth] of depths.entries()) {
      const bids = rows(depth, -1, ts + 1)
      const asks = rows(depth, 1, ts + 2)
      expect(keeper.take({ whole: true, bids, asks, ts })).toBe('in')
      // The decoder can reuse its lists once the keeper has read them.
      bids.reverse()
      asks.length = 0
      history.push(keeper.top(Infinity))
      if (depth > 1_000) {
        expect(keeper.take({ bids: [[4_000, 0]], asks: [[6_000, 44]] })).toBe(
          'in',
        )
        const edited = keeper.top(Infinity)
        expect(edited.bids).toHaveLength(depth - 1)
        expect(edited.bids[999][0]).toBe(3_999)
        expect(edited.asks[999]).toEqual([6_000, 44])
      }
    }
    for (const [ts, depth] of depths.entries()) {
      expect(history[ts]).toEqual({
        bids: rows(depth, -1, ts + 1),
        asks: rows(depth, 1, ts + 2),
        ts,
      })
    }
  })

  it('counts fractional contracts to fourteen significant digits', () => {
    for (const [contracts, unit] of [
      [3, 0.1],
      [7, 0.01],
      [1, 1e-12],
      [5, 0.00000001],
      [1, 999_999.99999999],
      [1, 1_000_000.00000001],
      [1, 1_234_567.12345678],
      [1, 99_999_999_999_999],
      [1, 100_000_000_000_001],
    ]) {
      const keeper = new BookKeeper({}, unit)
      keeper.take({ whole: true, bids: [[99, contracts]], asks: [] })
      const expected = Number((contracts * unit).toPrecision(14))
      expect(keeper.top(1).bids).toEqual([[99, expected]])
    }
  })

  it('keeps the same rounding on both sides of a decimal boundary', () => {
    // Include the neighbours of a power of ten, where a decimal place changes.
    const values = [
      Number.MIN_VALUE,
      1e-12,
      1e-8,
      0.1,
      0.3,
      10,
      999_999.99999999,
      1e6,
      1e14,
    ]
    for (const value of values) {
      for (const sign of [-1, 1]) {
        const amounts = [-32, -5, -1, 0, 1, 5, 32].map(
          (steps) => sign * value * (1 + steps * Number.EPSILON),
        )
        expect(amounts.map(significant)).toEqual(
          amounts.map((amount) => Number(amount.toPrecision(14))),
        )
      }
    }
    expect(significant(-0)).toBe(-0)
  })

  it('brings up deeper prices as hundreds of the best go away', () => {
    const keeper = new BookKeeper()
    const bids = Array.from({ length: 2500 }, (_, i): Level => [3000 - i, 1])
    Object.freeze(bids)
    keeper.take({ whole: true, bids, asks: [], upTo: bids.length })
    const before = keeper.top(600)
    expect(before.bids).toEqual(bids.slice(0, 600))
    const gone = Array.from({ length: 900 }, (_, i) => i)
    expect(
      keeper.take({
        bids: [
          [100, 2],
          [2100, 5],
        ],
        asks: [],
        gone: [[...gone, 2000], []],
      }),
    ).toBe('in')
    expect(keeper.top(Infinity).bids).toEqual([
      [2100, 5],
      ...bids.slice(901, 2000),
      ...bids.slice(2001),
    ])
    expect(before.bids).toEqual(bids.slice(0, 600))
  })

  it('keeps only the same view at the same depth', () => {
    const keeper = new BookKeeper()
    keeper.take(whole())
    const before = keeper.top(1)
    keeper.take(bid(99, 7, { ts: 2 }))
    const after = keeper.top(1)
    expect(after.ts).toBe(2)
    expect(after.bids).toBe(before.bids)
    expect(keeper.top(2).bids).toEqual([
      [100, 2],
      [99, 7],
    ])
    expect(keeper.top(2).asks).toHaveLength(2)
    keeper.take(bid(99, 0))
    expect(keeper.top(2).bids).toEqual([
      [100, 2],
      [98, 3],
    ])
    expect(keeper.top(1).bids).toEqual(before.bids)
  })

  it('hands out the same list again for a side nothing happened on', () => {
    const keeper = new BookKeeper()
    keeper.take(whole())
    const before = keeper.top(10)
    keeper.take(bid(100, 5))
    const after = keeper.top(10)
    expect(after.asks).toBe(before.asks)
    expect(after.bids).not.toBe(before.bids)
    keeper.take({ bids: [], asks: [], gone: [[], [0]] })
    expect(keeper.top(10).bids).toBe(after.bids)
    expect(keeper.top(10).asks).toEqual([[102, 1]])
  })

  it('counts contracts in coins, and adds up what the exchange said', () => {
    const [first, ...rest] = whole().bids
    const said = { ...whole(), bids: [first, ...rest], checksum: 6 }
    const sizes = ({ bids }: Pick<Book, 'bids'>) => bids.map(([, size]) => size)
    const sum = (book: Pick<Book, 'bids'>) =>
      sizes(book).reduce((all, size) => all + size)
    for (const rule of [{}, { checksum: sum }]) {
      const keeper = new BookKeeper(rule, 0.001)
      expect(keeper.take(said)).toBe('in')
      expect(sizes(keeper.top(10))).toEqual([0.002, 0.001, 0.003])
      expect(keeper.take({ ...bid(100, 3), checksum: 7 })).toBe('in')
      expect(sizes(keeper.top(2))).toEqual([0.003, 0.001])
    }
  })

  it('does not change under whoever has it', () => {
    const keeper = new BookKeeper()
    keeper.take(whole())
    const before = keeper.top(10)
    const copy = structuredClone(before)
    keeper.take(bid(100, 9))
    keeper.take(bid(100.5, 9))
    expect(before).toEqual(copy)
  })

  it('waits for the whole of it', () => {
    expect(new BookKeeper().take(bid(1, 1))).toBe('early')
  })

  it('takes away by place, as the book was before (Hyperliquid)', () => {
    const keeper = new BookKeeper()
    keeper.take(whole())
    keeper.take(bid(99.5, 7, { gone: [[0, 2], [1]] }))
    expect(prices(keeper)).toEqual([[99.5, 99], [101]])
  })

  it('misses a place that is not there', () => {
    const keeper = new BookKeeper()
    keeper.take(whole())
    expect(keeper.take(bid(99.5, 7, { gone: [[3], []] }))).toBe('gap')
  })

  it('follows a number that names the one before (OKX, Crypto.com)', () => {
    const keeper = new BookKeeper()
    keeper.take(whole(10))
    expect(keeper.take(bid(97, 1, { after: 10, seq: 15 }))).toBe('in')
    // A sign of life, and a server that starts to count anew.
    expect(keeper.take({ bids: [], asks: [], after: 15, seq: 15 })).toBe('in')
    expect(keeper.take(bid(96, 1, { after: 15, seq: 3 }))).toBe('in')
    expect(keeper.take(bid(95, 1, { after: 4, seq: 5 }))).toBe('gap')
  })

  it('does not apply an update with an unreadable sequence or range start', () => {
    const keeper = new BookKeeper()
    keeper.take(whole(10))
    expect(keeper.take(bid(100, 3, { seq: Number.NaN }))).toBe('gap')
    expect(keeper.take(bid(100, 4, { seq: 11, from: Number.NaN }))).toBe('gap')
    expect(keeper.top(1).bids).toEqual([[100, 2]])
  })

  it('joins a stream to a book by request (Binance, KuCoin, MEXC)', () => {
    const keeper = new BookKeeper({ whole: { to: '/', read: () => whole() } })
    keeper.take(whole(100))
    expect(keeper.take(bid(100, 77, { from: 90, seq: 99 }))).toBe('in')
    expect(keeper.top(1).bids).toEqual([[100, 2]])
    expect(keeper.take(bid(100, 8, { from: 98, seq: 103 }))).toBe('in')
    expect(keeper.top(1).bids).toEqual([[100, 8]])
    expect(keeper.take(bid(100, 9, { from: 104, seq: 104 }))).toBe('in')
    expect(keeper.take(bid(100, 10, { from: 106, seq: 107 }))).toBe('gap')
  })

  it('misses what lies between the request and the stream', () => {
    const keeper = new BookKeeper({ whole: { to: '/', read: () => whole() } })
    keeper.take(whole(100))
    expect(keeper.take(bid(1, 1, { from: 105, seq: 107 }))).toBe('gap')
  })

  it('goes by the one before once it has joined (Binance futures)', () => {
    const keeper = new BookKeeper({ whole: { to: '/', read: () => whole() } })
    keeper.take(whole(100))
    const next = (from: number, seq: number, after: number) =>
      keeper.take(bid(97, 1, { from, seq, after }))
    expect(next(80, 95, 79)).toBe('in')
    expect(next(99, 110, 95)).toBe('in')
    expect(next(115, 120, 110)).toBe('in')
    expect(next(121, 130, 119)).toBe('gap')
  })

  it('drops what falls out of its depth, and adds up (Kraken)', () => {
    const keeper = new BookKeeper({
      keep: 3,
      checksum: ({ bids }) => bids.reduce((sum, [price]) => sum + price, 0),
    })
    keeper.take(whole())
    expect(keeper.take(bid(100.5, 1, { checksum: 299.5 }))).toBe('in')
    expect(prices(keeper)[0]).toEqual([100.5, 100, 99])
    expect(keeper.take(bid(99.9, 1, { checksum: 1 }))).toBe('gap')
  })

  it('knows nothing of what is behind the last level it was given (Binance)', () => {
    const keeper = new BookKeeper()
    keeper.take({ ...whole(), upTo: 3 })
    // Three bids of three: there are more, and nobody said which.
    expect(keeper.take(bid(97, 5))).toBe('in')
    expect(prices(keeper)[0]).toEqual([100, 99, 98])
    // Two asks of three are all there are.
    keeper.take({ bids: [], asks: [[150, 1]] })
    expect(prices(keeper)[1]).toEqual([101, 102, 150])
    // What went away up there does not bring back what we did not see.
    expect(keeper.take(bid(100, 0))).toBe('in')
    expect(keeper.take(bid(99, 0))).toBe('gap')
  })

  it('does not trust itself when bid and ask stay crossed', () => {
    const keeper = new BookKeeper()
    keeper.take(whole())
    const taken = Array.from({ length: 7 }, () => keeper.take(bid(105, 1)))
    expect(taken[0]).toBe('in')
    expect(taken.at(-1)).toBe('gap')
  })
})
