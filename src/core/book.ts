// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * One order book, kept from what an exchange says about it. It notices when a
 * message is missing and says so, because a book with a hole in it looks just
 * like a right one.
 */

import type { BookNews, BookStream } from '../format'
import type { Book, Level } from '../types'

/**
 * How often in a row the best bid may stand at or above the best ask. One such
 * moment can be the exchange telling a trade in two messages. More of them mean
 * that a level was missed and will never go away.
 */
const CROSSED_AT_MOST = 5

export type Taken =
  /** It is in, or it was old news. */
  | 'in'
  /** There is no whole book yet that it could change. */
  | 'early'
  /** Something is missing, or about to be. The book has to be asked for again. */
  | 'gap'

/** The place of a price, or where it would go, in levels with the best first. */
function placeOf(levels: Array<Level>, price: number, falling: boolean) {
  let low = 0
  let high = levels.length
  while (low < high) {
    const middle = (low + high) >> 1
    const there = levels[middle][0]
    if (falling ? there > price : there < price) low = middle + 1
    else high = middle
  }
  return low
}

/**
 * Coinbase tells a book with tens of thousands of levels, and nearly all that
 * changes is among the first few hundred. Each of these changes would move all
 * of the rest by one place, so in a list this long they are made in a copy of
 * the front, and the rest moves once.
 */
const FRONT = 512
const LONG = 4 * FRONT

function change(
  levels: Array<Level>,
  changes: Array<Level>,
  falling: boolean,
): void {
  if (changes.length < 4 || levels.length < LONG) {
    changeEach(levels, changes, falling)
    return
  }
  const end = levels[FRONT - 1][0]
  const isNear = ([price]: Level) => (falling ? price >= end : price <= end)
  const front = levels.slice(0, FRONT)
  changeEach(front, changes.filter(isNear), falling)
  changeEach(
    levels,
    changes.filter((level) => !isNear(level)),
    falling,
  )
  levels.splice(0, FRONT, ...front)
}

function changeEach(
  levels: Array<Level>,
  changes: Array<Level>,
  falling: boolean,
): void {
  for (const level of changes) {
    const [price, size] = level
    const last = levels.at(-1)
    // Most whole books come with the best first.
    if (!last || (falling ? last[0] > price : last[0] < price)) {
      if (size > 0) levels.push(level)
      continue
    }
    const at = placeOf(levels, price, falling)
    const there = levels[at][0] === price
    if (size > 0) {
      if (there) levels[at] = level
      else levels.splice(at, 0, level)
    } else if (there) levels.splice(at, 1)
  }
}

/** Contracts in coins, without the dust that floating point leaves behind. */
export const times = (contracts: number, size: number): number =>
  Number((contracts * size).toPrecision(14))

/**
 * The last price of a side somebody told us all of. What changes behind it is
 * no use: we never knew what else is there, and a book with holes in it looks
 * like one where nobody wants to trade.
 */
type Edge = number | null

const edgeOf = (side: Array<Level>, upTo: number | undefined): Edge =>
  upTo !== undefined && side.length >= upTo ? side[side.length - 1][0] : null

const within = (
  changes: Array<Level>,
  edge: Edge,
  falling: boolean,
): Array<Level> =>
  edge === null
    ? changes
    : changes.filter(([price]) => (falling ? price >= edge : price <= edge))

const inCoins = (levels: Array<Level>, units: number): Array<Level> =>
  units === 1
    ? levels
    : levels.map(([price, size]): Level => [price, times(size, units)])

function drop(levels: Array<Level>, places: Array<number>): void {
  // From the back, so that the places before it still count.
  for (const place of [...places].sort((a, b) => b - a)) levels.splice(place, 1)
}

export class BookKeeper {
  private bids: Array<Level> = []
  private asks: Array<Level> = []
  /** What was handed out last, for as long as nothing changed on that side. */
  private shown: { bids: Array<Level> | null; asks: Array<Level> | null } = {
    bids: null,
    asks: null,
  }
  private loaded = false
  private ts = 0
  private seq: number | null = null
  /** The whole book was asked for, so the first change may overlap with it. */
  private overlaps = false
  private crossed = 0
  private lastBid: Edge = null
  private lastAsk: Edge = null
  /** With fewer levels than this on a side that goes on, we need to look again. */
  private enough = 0

  /** Sizes come in contracts of so many coins, and go out in coins. */
  constructor(
    private readonly rule: Pick<BookStream, 'keep' | 'checksum' | 'whole'> = {},
    private readonly units = 1,
  ) {}

  get ready(): boolean {
    return this.loaded
  }

  reset(): void {
    this.bids = []
    this.asks = []
    this.shown = { bids: null, asks: null }
    this.loaded = false
    this.seq = null
    this.overlaps = false
    this.crossed = 0
    this.lastBid = null
    this.lastAsk = null
    this.enough = 0
  }

  take(news: BookNews): Taken {
    if (news.whole) {
      this.reset()
      change(this.bids, this.read(news.bids), true)
      change(this.asks, this.read(news.asks), false)
      this.loaded = true
      this.seq = news.seq ?? null
      this.overlaps = this.rule.whole !== undefined
      this.lastBid = edgeOf(this.bids, news.upTo)
      this.lastAsk = edgeOf(this.asks, news.upTo)
      this.enough = (news.upTo ?? 0) / 2
      return this.settle(news)
    }
    if (!this.loaded) return 'early'
    if (news.seq !== undefined && this.seq !== null) {
      const next =
        news.after !== undefined
          ? news.after === this.seq
          : news.from !== undefined
            ? news.from <= this.seq + 1 && news.seq > this.seq
            : news.seq > this.seq
      if (!next) {
        if (news.seq <= this.seq) return 'in'
        const joins =
          this.overlaps && news.from !== undefined && news.from <= this.seq + 1
        if (!joins) return 'gap'
      }
      this.overlaps = false
    }
    if (news.seq !== undefined) this.seq = news.seq
    if (news.gone) {
      const [bids, asks] = news.gone
      if (
        bids.some((place) => place >= this.bids.length) ||
        asks.some((place) => place >= this.asks.length)
      ) {
        return 'gap'
      }
      drop(this.bids, bids)
      drop(this.asks, asks)
      if (bids.length > 0) this.shown.bids = null
      if (asks.length > 0) this.shown.asks = null
    }
    const bids = within(news.bids, this.lastBid, true)
    const asks = within(news.asks, this.lastAsk, false)
    if (bids.length > 0) {
      change(this.bids, this.read(bids), true)
      this.shown.bids = null
    }
    if (asks.length > 0) {
      change(this.asks, this.read(asks), false)
      this.shown.asks = null
    }
    // The price has walked most of the way to where our knowledge ends.
    const isThin =
      (this.lastBid !== null && this.bids.length < this.enough) ||
      (this.lastAsk !== null && this.asks.length < this.enough)
    return isThin ? 'gap' : this.settle(news)
  }

  /**
   * A copy of the list, and the same copy again for a side nothing happened on.
   * The levels in it are not copied: a level that changes becomes a new one, so
   * nothing changes under whoever holds this.
   */
  top(levels: number): Book {
    const { shown } = this
    shown.bids ??= this.write(this.bids, levels)
    shown.asks ??= this.write(this.asks, levels)
    return { bids: shown.bids, asks: shown.asks, ts: this.ts }
  }

  /**
   * Counting in coins once, when a level comes in, is a hundred times less work
   * than for the whole book each time it goes out. A checksum is over the sizes
   * as they came, so such a book has to wait with it.
   */
  private read(levels: Array<Level>): Array<Level> {
    return this.rule.checksum ? levels : inCoins(levels, this.units)
  }

  private write(levels: Array<Level>, most: number): Array<Level> {
    const top = levels.slice(0, most)
    return this.rule.checksum ? inCoins(top, this.units) : top
  }

  private settle(news: BookNews): Taken {
    const { keep, checksum } = this.rule
    if (keep !== undefined) {
      this.bids.length = Math.min(this.bids.length, keep)
      this.asks.length = Math.min(this.asks.length, keep)
    }
    this.ts = news.ts ?? Date.now()
    if (checksum && news.checksum !== undefined) {
      const sum = checksum({ bids: this.bids, asks: this.asks })
      if (sum !== null && sum !== news.checksum) return 'gap'
    }
    const isCrossed =
      this.bids.length > 0 &&
      this.asks.length > 0 &&
      this.bids[0][0] >= this.asks[0][0]
    this.crossed = isCrossed ? this.crossed + 1 : 0
    return this.crossed > CROSSED_AT_MOST ? 'gap' : 'in'
  }
}
