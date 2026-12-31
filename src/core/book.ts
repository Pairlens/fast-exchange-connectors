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
    if (there === price) return middle
    if (falling ? there > price : there < price) low = middle + 1
    else high = middle
  }
  return low
}

// Any whole amount that fits in fourteen digits is already exact.
export function significant(amount: number): number {
  return Number.isInteger(amount) && Math.abs(amount) < 1e14
    ? amount
    : Number(amount.toPrecision(14))
}

/** Contracts in coins, without the dust that floating point leaves behind. */
export const times = (contracts: number, size: number): number =>
  significant(contracts * size + 0)

/**
 * Coinbase tells a book with tens of thousands of levels, and nearly all that
 * changes is among the first few hundred. Keep the rest apart so that it does
 * not move a place on every change. Leave room on either side of the cut so a
 * small change cannot keep making us put the two lists together again.
 */
const FRONT = 512

type BookRule = Pick<BookStream, 'keep' | 'checksum' | 'whole'>

class Side {
  levels: Array<Level> = []
  #rest: Array<Level> = []
  #shown: Array<Level> | null = null
  #depth = 0

  /**
   * The last price of a side somebody told us all of. We cannot use changes
   * behind it, because we never knew what else was there.
   */
  edge: number | null = null

  readonly #falling: boolean

  constructor(
    falling: boolean,
    changes?: Array<Level>,
    units = 1,
    upTo?: number,
  ) {
    this.#falling = falling
    if (!changes?.length) return
    // A snapshot usually arrives in order, sometimes worst first. A level
    // that occurs twice or goes away still has to be read in arrival order.
    const descending = changes[0][0] > changes[changes.length - 1][0]
    let at = 0
    if (units === 1) {
      let last = descending ? Infinity : -Infinity
      for (; at < changes.length; at++) {
        const row = changes[at]
        if (!(row[1] > 0) || (descending ? row[0] >= last : row[0] <= last))
          break
        last = row[0]
      }
    }
    if (at === changes.length && descending === falling) {
      // trim will copy the levels we keep, once their number is known.
      this.levels = changes
    } else {
      this.levels = changes.slice(0, at)
      if (at < changes.length) this.change(changes, units, descending, at)
      if (descending !== falling) this.levels.reverse()
    }
    if (upTo !== undefined && this.levels.length >= upTo)
      this.edge = this.levels[this.levels.length - 1][0]
  }

  get length(): number {
    return this.levels.length + this.#rest.length
  }

  drop(places: Array<number>): void {
    if (!places.length) return
    // From the back, so that the places before it still count.
    for (const at of [...places].sort((a, b) => b - a)) {
      if (at < this.levels.length) this.levels.splice(at, 1)
      else this.#rest.splice(at - this.levels.length, 1)
    }
    this.#shown = null
  }

  change(
    changes: Array<Level>,
    units: number,
    falling = this.#falling,
    from = 0,
  ): void {
    const { levels, edge } = this
    const rest = this.#rest
    // Use one boundary throughout the message, even if its price is removed.
    const cut = rest[0]?.[0]
    for (let i = from; i < changes.length; i++) {
      const row = changes[i]
      const price = row[0]
      if (edge !== null && (falling ? price < edge : price > edge)) continue
      const side =
        cut !== undefined && (falling ? price <= cut : price >= cut)
          ? rest
          : levels
      const last = side[side.length - 1]
      const at =
        !last || (falling ? last[0] > price : last[0] < price)
          ? side.length
          : placeOf(side, price, falling)
      const there = at < side.length && side[at][0] === price
      const size = units === 1 ? row[1] : times(row[1], units)
      if (size > 0) {
        const level: Level = units === 1 ? row : [price, size]
        if (there) side[at] = level
        else if (at === side.length) side.push(level)
        else if (at === 0) side.unshift(level)
        else side.splice(at, 0, level)
      } else if (there) {
        if (at === 0) side.shift()
        else side.splice(at, 1)
      } else continue
      const place = side === levels ? at : levels.length + at
      if (place < this.#depth || this.#depth < 0) this.#shown = null
    }
  }

  trim({ keep, checksum }: BookRule, source: Array<Level>): void {
    const levels = this.levels
    const rest = this.#rest
    // A checksum always gets the whole side, best first.
    if (
      keep === undefined &&
      !checksum &&
      (levels.length > FRONT * 2 || (rest.length && levels.length < FRONT / 2))
    ) {
      const all = rest.length ? levels.concat(rest) : levels
      this.levels = all.slice(0, FRONT)
      this.#rest = all.slice(FRONT)
    } else if (levels === source) this.levels = levels.slice(0, keep)
    else if (keep !== undefined && levels.length > keep) levels.length = keep
  }

  top(most: number, units: number): Array<Level> {
    if (this.#shown && this.#depth === most) return this.#shown
    this.#depth = most
    const end = most <= -1 ? Math.max(this.length + Math.trunc(most), 0) : most
    const levels = this.levels
    const rest = this.#rest
    const top =
      rest.length && end > levels.length
        ? levels.concat(
            end >= this.length ? rest : rest.slice(0, end - levels.length),
          )
        : levels.slice(0, end)
    if (units !== 1) {
      for (let i = 0; i < top.length; i++)
        top[i] = [top[i][0], times(top[i][1], units)]
    }
    this.#shown = top
    return top
  }
}

/** A one-time read needs no sequence tracking or second copy of either side. */
export function snapshot(news: BookNews, units: number, levels: number): Book {
  return {
    bids: new Side(true, news.bids, units).levels.slice(0, levels),
    asks: new Side(false, news.asks, units).levels.slice(0, levels),
    ts: news.ts ?? Date.now(),
  }
}

export class BookKeeper {
  #bids = new Side(true)
  #asks = new Side(false)
  #loaded = false
  #ts = 0
  #seq: number | null = null
  /** The whole book was asked for, so the first change may overlap with it. */
  #overlaps = false
  #crossed = 0
  /** With fewer levels than this on a side that goes on, we need to look again. */
  #enough = 0

  readonly #rule: BookRule
  readonly #units: number

  /** Sizes come in contracts of so many coins, and go out in coins. */
  constructor(rule: BookRule = {}, units = 1) {
    this.#rule = rule
    this.#units = units
  }

  get ready(): boolean {
    return this.#loaded
  }

  reset(): void {
    this.#bids = new Side(true)
    this.#asks = new Side(false)
    this.#loaded = false
  }

  take(news: BookNews): Taken {
    const units = this.#rule.checksum ? 1 : this.#units
    if (news.whole) {
      this.#bids = new Side(true, news.bids, units, news.upTo)
      this.#asks = new Side(false, news.asks, units, news.upTo)
      this.#crossed = 0
      this.#loaded = true
      this.#seq = news.seq ?? null
      this.#overlaps = this.#rule.whole !== undefined
      this.#enough = (news.upTo ?? 0) / 2
      return this.#settle(news)
    }
    if (!this.#loaded) return 'early'
    const { seq, after, from } = news
    const prev = this.#seq
    if (seq !== undefined && prev !== null) {
      // An explicit predecessor can also announce a sequence reset. Only
      // the first range after a requested snapshot may straddle that reset.
      if (after !== prev) {
        if (seq <= prev) return 'in'
        const joins = from !== undefined && from <= prev + 1
        const next =
          after === undefined && seq > prev && (from === undefined || joins)
        if (!next && !(this.#overlaps && joins)) return 'gap'
      }
      this.#overlaps = false
    }
    if (seq !== undefined) this.#seq = seq
    if (news.gone) {
      const [bids, asks] = news.gone
      if (
        bids.some((place) => place >= this.#bids.length) ||
        asks.some((place) => place >= this.#asks.length)
      ) {
        return 'gap'
      }
      this.#bids.drop(bids)
      this.#asks.drop(asks)
    }
    if (news.bids.length) this.#bids.change(news.bids, units)
    if (news.asks.length) this.#asks.change(news.asks, units)
    // The price has walked most of the way to where our knowledge ends.
    const isThin =
      (this.#bids.edge !== null && this.#bids.length < this.#enough) ||
      (this.#asks.edge !== null && this.#asks.length < this.#enough)
    return isThin ? 'gap' : this.#settle(news)
  }

  /**
   * The same copy again for as long as nothing changed in the part on view.
   * A level that changes becomes a new one, so nothing changes under whoever
   * holds a copy of the list.
   */
  top(levels: number): Book {
    // A checksum is over the sizes as they came. Only then do we have to
    // count contracts in coins here instead of once when a level comes in.
    const units = this.#rule.checksum ? this.#units : 1
    return {
      bids: this.#bids.top(levels, units),
      asks: this.#asks.top(levels, units),
      ts: this.#ts,
    }
  }

  #settle(news: BookNews): Taken {
    const { checksum } = this.#rule
    this.#bids.trim(this.#rule, news.bids)
    this.#asks.trim(this.#rule, news.asks)
    this.#ts = news.ts ?? Date.now()
    if (checksum && news.checksum !== undefined) {
      const sum = checksum({ bids: this.#bids.levels, asks: this.#asks.levels })
      if (sum !== null && sum !== news.checksum) return 'gap'
    }
    const isCrossed = this.#bids.levels[0]?.[0] >= this.#asks.levels[0]?.[0]
    this.#crossed = isCrossed ? this.#crossed + 1 : 0
    return this.#crossed > CROSSED_AT_MOST ? 'gap' : 'in'
  }
}
