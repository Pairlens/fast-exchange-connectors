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

// Both sides sort from the smallest rank to the largest. Flipping the
// sign for bids is exact. The prices and amounts themselves are untouched.
type Direction = -1 | 1
const BIDS = -1
const ASKS = 1

/** The place of a price, or where it would go, in levels with the best first. */
function placeOf(levels: Array<Level>, rank: number, direction: Direction) {
  // The caller handles an empty side. Check the best price before
  // searching the rest, since an improved quote also goes here.
  const first = direction * levels[0][0]
  if (first >= rank) return 0
  let low = 1
  let high = levels.length
  while (low < high) {
    const middle = (low + high) >> 1
    const there = direction * levels[middle][0]
    if (there === rank) return middle
    if (there < rank) low = middle + 1
    else high = middle
  }
  return low
}

// A price or size displayed in coins keeps fourteen significant digits.
// Six whole digits leave at least eight places for the fraction. Below
// one million, a multiple of 1e-8 therefore fits, including 1e6 itself.
// Half a rounding step is at least 5e-15 of the amount. Only take this
// shortcut well inside that step, allowing for the binary division too.
export function significant(amount: number): number {
  if (Number.isInteger(amount) && Math.abs(amount) < 1e14) return amount
  const scaled = amount * 1e8
  const nearest = Math.round(scaled) / 1e8
  return Math.abs(scaled) < 1e14 &&
    Math.abs(amount - nearest) <= Math.abs(amount) * 1e-15
    ? nearest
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

type Side = {
  levels: Array<Level>
  rest: Array<Level>
  depth: number
  shown: Array<Level> | null
  /** Changes beyond a partial snapshot cannot be trusted. */
  edge: number | null
}

const count = (book: Side) => book.levels.length + book.rest.length

function side(
  order: Direction,
  changes: Array<Level> = [],
  units = 1,
  upTo?: number,
): Side {
  const book: Side = {
    levels: changes,
    rest: [],
    depth: 0,
    shown: null,
    edge: null,
  }
  if (!changes.length) return book
  // A snapshot usually arrives in order, sometimes worst first. A level
  // that occurs twice or goes away still has to be read in arrival order.
  const direction = changes[0][0] > changes[changes.length - 1][0] ? BIDS : ASKS
  let at = 0
  if (units === 1) {
    let last = -Infinity
    for (; at < changes.length; at++) {
      const row = changes[at]
      const current = direction * row[0]
      if (!(row[1] > 0) || current <= last) break
      last = current
    }
  }
  if (at !== changes.length || direction !== order) {
    book.levels = changes.slice(0, at)
    if (at < changes.length) change(book, changes, units, direction, at)
    if (direction !== order) book.levels.reverse()
  }
  if (upTo !== undefined && book.levels.length >= upTo)
    book.edge = book.levels[book.levels.length - 1][0]
  return book
}

function change(
  book: Side,
  changes: Array<Level>,
  units: number,
  direction: Direction,
  from = 0,
): void {
  const { levels, edge, rest } = book
  // Use one boundary throughout the message, even if its price is removed.
  const cut = rest[0]?.[0]
  for (let i = from; i < changes.length; i++) {
    const row = changes[i]
    const price = row[0]
    const rank = direction * price
    if (edge !== null && rank > direction * edge) continue
    const side = cut !== undefined && rank >= direction * cut ? rest : levels
    const last = side[side.length - 1]
    const at =
      !last || direction * last[0] < rank
        ? side.length
        : placeOf(side, rank, direction)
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
    if (place < book.depth || book.depth < 0) book.shown = null
  }
}

function drop(book: Side, places: Array<number>): void {
  if (!places.length) return
  const { levels, rest } = book
  // From the back, so that the places before it still count.
  for (const at of [...places].sort((a, b) => b - a)) {
    if (at < levels.length) levels.splice(at, 1)
    else rest.splice(at - levels.length, 1)
  }
  book.shown = null
}

function trim(
  book: Side,
  { keep, checksum }: BookRule,
  source: Array<Level>,
  spare: Array<Level>,
): Array<Level> {
  const { levels, rest } = book
  // A checksum always gets the whole side, best first.
  if (
    keep === undefined &&
    !checksum &&
    (levels.length > FRONT * 2 || (rest.length && levels.length < FRONT / 2))
  ) {
    const all = rest.length ? levels.concat(rest) : levels
    book.levels = all.slice(0, FRONT)
    // A view always has its own array. When the next snapshot has the
    // same depth, refill the private tail without retaining a larger one.
    if (spare.length === all.length - FRONT) {
      for (let i = 0; i < spare.length; i++) spare[i] = all[i + FRONT]
      book.rest = spare
    } else book.rest = all.slice(FRONT)
  } else if (levels === source) book.levels = levels.slice(0, keep)
  else if (keep !== undefined && levels.length > keep) levels.length = keep
  return book.levels
}

function show(book: Side, most: number, units: number): Array<Level> {
  if (book.shown && book.depth === most) return book.shown
  book.depth = most
  const end = most <= -1 ? Math.max(count(book) + Math.trunc(most), 0) : most
  const { levels, rest } = book
  const top =
    rest.length && end > levels.length
      ? levels.concat(
          end >= count(book) ? rest : rest.slice(0, end - levels.length),
        )
      : levels.slice(0, end)
  if (units !== 1) {
    for (let i = 0; i < top.length; i++)
      top[i] = [top[i][0], times(top[i][1], units)]
  }
  book.shown = top
  return top
}

/** A one-time read needs no sequence tracking or second copy of either side. */
export function snapshot(news: BookNews, units: number, levels: number): Book {
  return {
    bids: side(BIDS, news.bids, units).levels.slice(0, levels),
    asks: side(ASKS, news.asks, units).levels.slice(0, levels),
    ts: news.ts ?? Date.now(),
  }
}

export class BookKeeper {
  #bids = side(BIDS)
  #asks = side(ASKS)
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
    this.#bids = side(BIDS)
    this.#asks = side(ASKS)
    this.#loaded = false
  }

  take(news: BookNews): Taken {
    const units = this.#rule.checksum ? 1 : this.#units
    const previousBids = this.#bids
    const previousAsks = this.#asks
    if (news.whole) {
      this.#bids = side(BIDS, news.bids, units, news.upTo)
      this.#asks = side(ASKS, news.asks, units, news.upTo)
      this.#crossed = 0
      this.#loaded = true
      this.#seq = news.seq ?? null
      this.#overlaps = this.#rule.whole !== undefined
      this.#enough = (news.upTo ?? 0) / 2
    } else {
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
        const [bidPlaces, askPlaces] = news.gone
        if (
          bidPlaces.some((place) => place >= count(previousBids)) ||
          askPlaces.some((place) => place >= count(previousAsks))
        ) {
          return 'gap'
        }
        drop(previousBids, bidPlaces)
        drop(previousAsks, askPlaces)
      }
      if (news.bids.length) change(previousBids, news.bids, units, BIDS)
      if (news.asks.length) change(previousAsks, news.asks, units, ASKS)
      // The price has walked most of the way to where our knowledge ends.
      const isThin =
        (previousBids.edge !== null && count(previousBids) < this.#enough) ||
        (previousAsks.edge !== null && count(previousAsks) < this.#enough)
      if (isThin) return 'gap'
    }
    const { checksum } = this.#rule
    const bids = trim(this.#bids, this.#rule, news.bids, previousBids.rest)
    const asks = trim(this.#asks, this.#rule, news.asks, previousAsks.rest)
    this.#ts = news.ts ?? Date.now()
    if (checksum && news.checksum !== undefined) {
      const sum = checksum({ bids, asks })
      if (sum !== null && sum !== news.checksum) return 'gap'
    }
    const isCrossed = bids[0]?.[0] >= asks[0]?.[0]
    this.#crossed = isCrossed ? this.#crossed + 1 : 0
    return this.#crossed > CROSSED_AT_MOST ? 'gap' : 'in'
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
      bids: show(this.#bids, levels, units),
      asks: show(this.#asks, levels, units),
      ts: this.#ts,
    }
  }
}
