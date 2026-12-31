// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * What an account hears about its orders, put together.
 *
 * Exchanges say it in pieces. One message says that an order is over and
 * another what it was filled at, in any order, and a third kind lists all that
 * is open. Out of this comes one thing: an order, whole, each time something
 * about it changed. An order is not told as filled before its price is known,
 * because whoever counts a profit counts it then.
 *
 * It opens no connection. It is handed what came in, and two ways to ask.
 */

import {
  ZERO,
  compare,
  decimal,
  divide,
  minus,
  multiply,
  plus,
  writeDecimal,
} from './decimal'
import type { Fill, OrderNews, OrderOut } from '../format'
import type { AccountOrder, Market, StopAndTarget } from '../types'
import type { Decimal } from './decimal'

export type OrderKeeperOptions = {
  market: (id: string) => Market | null
  /** What somebody called it. What the exchange has when left out. */
  nameOf?: (order: Pick<OrderNews, 'id' | 'ownId'>) => string | null
  order: (market: Market, id: string) => Promise<OrderNews | null>
  /** Our last trades. Left out when an order says itself what it filled at. */
  fills?: () => Promise<Array<Fill>>
  /** All trades of one order. See `AccountFile.fillsOf`. */
  fillsOf?: (market: Market, id: string) => Promise<Array<Fill>>
  /** See `AccountFile.linksLater`. */
  linksLater?: boolean
  /** See `AccountFile.became`. `order` finds out what became of one then. */
  follows?: boolean
  /** See `AccountFile.forgets`. */
  forgets?: boolean
  /** How long an order nobody knows may turn out to be one we do. */
  holdMs?: number
  say: (order: AccountOrder) => void
}

type Kept = {
  news: OrderNews
  /** One trade needs no map until a second one arrives. */
  fills: Fill | Map<string, Fill> | null
  total: Total | null
  /** What was told about it last, to tell only what is new. */
  told: string
  /** In how many lists of open orders in a row it was missing. */
  missing: number
  /** Counts the times its trades were asked for. */
  asked: number
  /** Counts the times the exchange did not know it. */
  unknown: number
  timer: ReturnType<typeof setTimeout> | undefined
}

/** An order nobody knows, until it is clear where it came from. */
type Held = {
  news: Array<[OrderNews, Array<Fill>]>
  timer: ReturnType<typeof setTimeout>
}

/** Trades come a moment after the word that an order is over. */
const FILLS_AFTER_MS = [1_500, 4_000, 10_000]
/** Orders somebody placed elsewhere are looked up no faster than this. */
const LOOK_UP_EVERY_MS = 500
const LOOK_UP_AT_LEAST_EVERY_MS = 30_000
const LOOK_UPS_WAITING = 50
/** So often an exchange may not know an order it just told us about. */
const LOOK_UPS_EACH = 3
const HOLD_MS = 2_000
const KEPT_ORDERS = 1_000
/** How many places the price of several trades together gets. */
const PRICE_PLACES = 12

export const isOver = (state: AccountOrder['state'] | undefined): boolean =>
  state !== undefined && state !== 'open'

type Sum = { filled: Decimal; averagePrice: string; fee: AccountOrder['fee'] }

/** Keep the exact worth of every fill. Only the displayed average is shortened. */
class Total {
  filled = ZERO
  #worth = ZERO
  #paid = ZERO
  /** Undefined before the first fee, null once there is more than one currency. */
  #currency?: string | null

  constructor(fills?: Iterable<Fill>) {
    if (fills) for (const fill of fills) this.add(fill)
  }

  add(fill: Fill, previous?: Fill): void {
    const size = decimal(fill.size)
    const worth = multiply(size, decimal(fill.price))
    if (fill.fee) {
      const { amount, currency } = fill.fee
      this.#paid = plus(this.#paid, decimal(amount))
      this.#currency =
        this.#currency === undefined || this.#currency === currency
          ? currency
          : null
    }
    // A later trade with its fee replaces one without it.
    if (previous) {
      const old = decimal(previous.size)
      this.filled = minus(this.filled, old)
      this.#worth = minus(this.#worth, multiply(old, decimal(previous.price)))
    }
    this.filled = plus(this.filled, size)
    this.#worth = plus(this.#worth, worth)
  }

  sum(): Sum | null {
    const { filled } = this
    if (filled.digits === 0n) return null
    return {
      filled,
      averagePrice: writeDecimal(divide(this.#worth, filled, PRICE_PLACES)),
      // Some of one coin and some of another are no amount of either.
      fee:
        this.#currency == null
          ? null
          : { amount: writeDecimal(this.#paid), currency: this.#currency },
    }
  }
}

export const sumOf = (fills: Iterable<Fill>): Sum | null =>
  new Total(fills).sum()

/** A stop and a target, the way somebody gave them. */
function pricesOf({
  trigger,
  otherTrigger,
}: Pick<OrderNews, 'trigger' | 'otherTrigger'>): StopAndTarget | null {
  if (!trigger) return null
  const { kind, price } = trigger
  const other = otherTrigger?.price
  if (kind === 'stop') {
    return other ? { stop: price, target: other } : { stop: price }
  }
  return other ? { stop: other, target: price } : { target: price }
}

/** One order out of everything that is known about it. */
export function wholeOrder(
  news: OrderNews,
  market: Market,
  sum: Sum | null,
  clientOrderId: string | null = news.ownId ?? null,
): AccountOrder {
  const per = decimal(market.contractSize)
  const size = multiply(decimal(news.size ?? 0), per)
  const said = multiply(decimal(news.filled ?? 0), per)
  const added = sum ? multiply(sum.filled, per) : ZERO
  const isAll = compare(added, said) >= 0
  const filled = isAll ? added : said
  // One that closes a whole position may have no size at all.
  const isFull = size.digits > 0n && compare(filled, size) >= 0
  // Trades that are only part of it do not beat an order that says it all.
  const trades = isAll || !news.averagePrice ? sum : null
  const createdAt = news.createdAt ?? news.updatedAt ?? 0
  const { state = 'open', type = 'limit' } = news
  return {
    id: news.id,
    clientOrderId,
    market,
    side: news.side,
    type,
    price: type === 'limit' ? (news.price ?? null) : null,
    trigger: pricesOf(news),
    paired: news.paired ?? false,
    reduceOnly: news.reduceOnly ?? false,
    wholePosition: news.wholePosition ?? false,
    // One for so much money is as big as what it bought.
    size: writeDecimal(size.digits > 0n ? size : filled),
    filled: writeDecimal(filled),
    averagePrice: trades?.averagePrice ?? news.averagePrice ?? null,
    fee:
      trades?.fee ??
      news.fee ??
      (news.quoteFee
        ? { amount: news.quoteFee, currency: market.quote }
        : null),
    // Its trades say so a moment before the exchange does.
    state: state === 'open' && isFull ? 'filled' : state,
    why: news.why ?? null,
    createdAt,
    updatedAt: news.updatedAt ?? createdAt,
  }
}

/** What is known about an order, with this added to it. */
export function addNews(known: OrderNews, news: OrderNews): OrderNews {
  // Most missing fields are already known. Restore those in the result
  // instead of making a second copy of the message and deleting them.
  const added = { ...known, ...news }
  const fields: Partial<Record<keyof OrderNews, unknown>> = added
  for (const key of Object.keys(news) as Array<keyof OrderNews>) {
    if (news[key] === undefined) {
      if (Object.hasOwn(known, key)) fields[key] = known[key]
      else delete added[key]
    }
  }
  // Over is over, whatever arrives late.
  if (isOver(known.state)) {
    added.state = known.state
    added.why = known.why
  }
  // An exchange forgets the trigger of an order once it went off, and may
  // call that the moment the order began.
  added.trigger = news.trigger ?? known.trigger
  added.createdAt =
    known.createdAt === undefined
      ? news.createdAt
      : Math.min(known.createdAt, news.createdAt ?? Infinity)
  added.updatedAt = Math.max(known.updatedAt ?? 0, news.updatedAt ?? 0)
  // A list may be from the moment before a trade.
  added.filled =
    known.filled && news.filled && isMore(known.filled, news.filled)
      ? known.filled
      : added.filled
  return added
}

/**
 * The order somebody placed, told as the one it became when its trigger went
 * off. What it was then called and how it began is not what it was.
 */
export const asFirst = (
  { ownId: _, trigger: __, ...now }: OrderNews,
  id: string,
): OrderNews => ({ ...now, id, nowId: now.nowId ?? now.id })

/** Numbers of orders begin again on every market of some exchanges. */
const placeOf = (marketId: string, id: string): string => `${marketId} ${id}`

/** The same news, about the number the order began with. */
function nameOf(
  firsts: Map<string, string> | undefined,
  news: OrderNews,
): OrderNews {
  if (!firsts?.size) return news
  const first = firsts.get(placeOf(news.marketId, news.id))
  return first === undefined ? news : asFirst(news, first)
}

/** One list out of several that may tell of the same order. */
export function joinNews(all: Array<OrderNews>): Array<OrderNews> {
  const firsts = new Map<string, string>()
  for (const { id, nowId, marketId } of all) {
    if (nowId && nowId !== id) firsts.set(placeOf(marketId, nowId), id)
  }
  const found = new Map<string, OrderNews>()
  for (const news of all) {
    const each = nameOf(firsts, news)
    const place = placeOf(each.marketId, each.id)
    const known = found.get(place)
    found.set(place, known ? addNews(known, each) : each)
  }
  return [...found.values()]
}

/** The trades of each order. */
export function fillsOf(fills: Array<Fill>): (news: OrderNews) => Array<Fill> {
  const found = new Map<string, Array<Fill>>()
  for (const fill of fills) {
    const place = placeOf(fill.marketId, fill.orderId)
    const there = found.get(place)
    if (there) there.push(fill)
    else found.set(place, [fill])
  }
  return ({ marketId, id }) => found.get(placeOf(marketId, id)) ?? []
}

const isMore = (a: string, b: string): boolean =>
  a !== b && compare(decimal(a), decimal(b)) > 0

export const coins = (size: string, market: Market): string =>
  writeDecimal(multiply(decimal(size), decimal(market.contractSize)))

export class OrderKeeper {
  /** By market and number. */
  readonly #kept = new Map<string, Kept>()
  /** Orders on their way out, by our id. What we know of them nobody says. */
  #ours?: Map<string, Partial<OrderNews>>
  /** The number an order began with, by the place of what it became. */
  #firsts?: Map<string, string>
  #held?: Map<string, Held>
  #lookingUp?: Set<string>
  #looking = false
  #wake: (() => void) | null = null
  // Once a full history is all open, skip the scan until an order ends.
  #mayDrop = false
  #hasList = false
  // A new order only has to look among pending triggers. Rebuild in the
  // original order if the trigger is learned after the order itself.
  #triggers: Array<Kept> | null = []
  /** The next list is the first one after a time without a connection. */
  #isBack = false
  #stopped = false

  readonly #opts: OrderKeeperOptions

  constructor(opts: OrderKeeperOptions) {
    this.#opts = opts
  }

  /** An order is about to leave. Its first word may come before its answer. */
  sending(order: OrderOut): void {
    const ours = (this.#ours ??= new Map())
    ours.set(order.id, {
      ownId: order.id,
      type: order.type,
      price: order.type === 'limit' ? order.price : null,
      trigger: order.trigger,
      otherTrigger: order.otherTrigger,
      reduceOnly: order.reduceOnly,
      wholePosition: false,
      ...(order.isMoney ? {} : { size: order.size }),
    })
    if (ours.size > KEPT_ORDERS) forgetFirst(ours)
  }

  /** It was taken. Should its first word go by unheard, a list will miss it. */
  sent(id: string, order: OrderOut): void {
    const marketId = order.market.id
    if (this.#kept.has(placeOf(marketId, id))) return
    this.#keep({
      id,
      marketId,
      side: order.side,
      ownId: order.id,
      state: 'open',
      createdAt: Date.now(),
    })
  }

  /** The connection is back, and something may have gone by unheard. */
  back(): void {
    this.#isBack = true
  }

  /** With the trades that were told of in the same breath. */
  takeOrders(all: Array<OrderNews>, fills?: Array<Fill>): void {
    const tradesOf = fills?.length ? fillsOf(fills) : undefined
    for (const news of all) this.#take(news, tradesOf?.(news), true)
  }

  /** All that is open now. */
  takeList(all: Array<OrderNews>): void {
    const listed = new Set<string>()
    const isFirst = !this.#hasList
    this.#hasList = true
    for (const each of joinNews(all)) {
      const news = nameOf(this.#firsts, each)
      const place = placeOf(news.marketId, news.id)
      listed.add(place)
      if (isFirst && !this.#kept.has(place) && !this.#held?.has(place)) {
        // What was open before anybody listened is not news.
        const kept = this.#keep(news, place)
        if (isOver(kept.news.state)) this.#mayDrop = true
        const order = this.#orderOf(kept)
        if (order) kept.told = wordsOf(order)
      } else this.#take(news)
    }
    const patience = this.#isBack ? 1 : 2
    this.#isBack = false
    for (const [place, kept] of this.#kept) {
      if (listed.has(place) || isOver(kept.news.state) || !kept.news.state) {
        kept.missing = 0
      } else if (++kept.missing >= patience) this.#lookUp(place)
    }
  }

  takeFills(all: Array<Fill>, areOld = false): void {
    const touched = new Set<string>()
    for (const fill of all) {
      const place = placeOf(fill.marketId, fill.orderId)
      let kept = this.#kept.get(place)
      if (!kept) {
        if (areOld) continue
        kept = this.#keep(
          {
            id: fill.orderId,
            marketId: fill.marketId,
            side: fill.side,
            ...(fill.ownId === null ? {} : { ownId: fill.ownId }),
            updatedAt: fill.ts,
          },
          place,
        )
      }
      if (addFill(kept, fill)) touched.add(place)
    }
    for (const place of touched) this.#review(place)
  }

  stop(): void {
    this.#stopped = true
    this.#wake?.()
    for (const { timer } of this.#kept.values())
      if (timer !== undefined) clearTimeout(timer)
    for (const { timer } of this.#held?.values() ?? []) clearTimeout(timer)
    this.#kept.clear()
    this.#triggers = null
    this.#held = this.#firsts = this.#ours = undefined
    this.#lookingUp?.clear()
  }

  #take(said: OrderNews, fills: Array<Fill> = [], mayHold = false): void {
    const market = this.#opts.market(said.marketId)
    if (!market) return
    const news = nameOf(this.#firsts, said)
    const place = placeOf(news.marketId, news.id)
    const held = this.#held?.get(place)
    if (held) {
      held.news.push([news, fills])
      return
    }
    const waited =
      this.#triggers?.length !== 0 && this.#trigger(place, news, mayHold)
    if (waited === 'hold') {
      const pending: Held['news'] = [[news, fills]]
      const timer = setTimeout(() => {
        this.#held?.delete(place)
        // Nobody said so, then it is an order like any other.
        for (const [each, trades] of pending) this.#take(each, trades)
      }, this.#opts.holdMs ?? HOLD_MS)
      ;(this.#held ??= new Map()).set(place, { news: pending, timer })
      return
    }
    if (waited) {
      this.#link(waited, news.id)
      this.#take(news, fills)
      return
    }
    this.#keep(news, place, fills)
    this.#review(place, market)
    // Its trigger went off, and nobody says what it became.
    if (this.#opts.follows && !news.state && !news.nowId) this.#lookUp(place)
  }

  // Orders that go on under another number

  /** What was heard of `nowId` was about this order. */
  #link(kept: Kept, nowId: string): void {
    const { marketId, id } = kept.news
    const now = placeOf(marketId, nowId)
    const firsts = (this.#firsts ??= new Map())
    if (firsts.has(now)) return
    firsts.set(now, id)
    if (firsts.size > KEPT_ORDERS) forgetFirst(firsts)
    const held = this.#held?.get(now)
    if (held) {
      clearTimeout(held.timer)
      this.#held?.delete(now)
      for (const [news, fills] of held.news) {
        kept.news = addNews(kept.news, asFirst(news, id))
        for (const fill of fills) addFill(kept, fill)
      }
    }
    const other = this.#kept.get(now)
    if (other) {
      this.#drop(other)
      kept.news = addNews(kept.news, asFirst(other.news, id))
      const { fills } = other
      if (fills instanceof Map) {
        for (const fill of fills.values()) addFill(kept, fill)
      } else if (fills) addFill(kept, fills)
    }
  }

  /** A trigger may give an order another number. Some exchanges send the
   * link a little later. Otherwise our own id is enough to match it now. */
  #trigger(
    place: string,
    news: OrderNews,
    mayHold: boolean,
  ): Kept | 'hold' | null {
    const hold = mayHold && this.#opts.linksLater && !news.nowId
    const { ownId } = news
    if (news.trigger || (!hold && !ownId) || this.#kept.has(place)) return null
    const ours = ownId !== undefined && this.#ours?.has(ownId ?? '')
    let match: Kept | null = null
    this.#triggers ??= [...this.#kept.values()].filter(
      ({ news }) => news.trigger,
    )
    for (const kept of this.#triggers) {
      const other = kept.news
      if (other.marketId !== news.marketId || isOver(other.state)) continue
      if (hold && other.side === news.side && (!ours || other.ownId === ownId))
        return 'hold'
      if (ownId && other.ownId === ownId) {
        if (!hold) return kept
        match ??= kept
      }
    }
    return match
  }

  /** Adds what this says to what is known. */
  #keep(
    news: OrderNews,
    place = placeOf(news.marketId, news.id),
    fills?: Array<Fill>,
  ): Kept {
    const there = this.#kept.get(place)
    const known = there?.news
    const ownId = news.ownId ?? known?.ownId
    const ours = ownId ? this.#ours?.get(ownId) : undefined
    // A first update has nothing to merge. Own a copy either way, since
    // later fills advance its time without changing the original message.
    const merged =
      !there && !ours
        ? { ...news, updatedAt: Math.max(0, news.updatedAt ?? 0) }
        : addNews({ ...news, ...ours, ...known }, news)
    const kept: Kept = there ?? {
      news: merged,
      fills: null,
      total: null,
      told: '',
      missing: 0,
      asked: 0,
      unknown: 0,
      timer: undefined,
    }
    kept.news = merged
    if (merged.trigger && !known?.trigger && !isOver(merged.state)) {
      if (there) this.#triggers = null
      else this.#triggers?.push(kept)
    }
    if (fills) {
      for (const fill of fills) addFill(kept, fill)
      if (news.nowId && news.nowId !== news.id) this.#link(kept, news.nowId)
    }
    if (!there) {
      // A late link may already have made room. Never drop what came in
      // before it is reviewed, even if it is the only order that is over.
      if (this.#kept.size >= KEPT_ORDERS) this.#makeRoom()
      this.#kept.set(place, kept)
    }
    return kept
  }

  #orderOf(
    kept: Kept,
    market = this.#opts.market(kept.news.marketId),
  ): AccountOrder | null {
    const sum = kept.total?.sum() ?? null
    const name = this.#opts.nameOf?.(kept.news)
    return market && wholeOrder(kept.news, market, sum, name)
  }

  #review(place: string, market?: Market): void {
    const kept = this.#kept.get(place)
    if (!kept || this.#stopped) return
    if (isOver(kept.news.state)) this.#mayDrop = true
    const isVague = kept.news.type === undefined || kept.news.size === undefined
    if (isVague && kept.unknown < LOOK_UPS_EACH) {
      this.#lookUp(place)
      return
    }
    const order = this.#orderOf(kept, market)
    if (!order) return
    const { fills, fillsOf } = this.#opts
    if (fills) {
      const added = kept.total
        ? multiply(kept.total.filled, decimal(order.market.contractSize))
        : ZERO
      if (compare(added, decimal(order.filled)) >= 0) {
        if (kept.timer !== undefined) clearTimeout(kept.timer)
        kept.timer = undefined
      } else if (
        this.#later(place, kept, async () => {
          const all = await fills()
          this.takeFills(
            all.filter(({ orderId }) => orderId === order.id),
            true,
          )
        })
      )
        return
    }
    const words = wordsOf(order)
    if (words !== kept.told) {
      kept.told = words
      this.#opts.say(order)
    }

    if (
      fillsOf &&
      !this.#stopped &&
      isOver(order.state) &&
      !order.fee &&
      order.filled !== '0'
    ) {
      const id = kept.news.nowId ?? kept.news.id
      this.#later(place, kept, async () => {
        replaceFills(kept, await fillsOf(order.market, id))
      })
    }
  }

  /** The price may have to wait for trades. Fees can come after the order
   * is reported. The two lookups share a retry budget and a single timer. */
  #later(place: string, kept: Kept, learn: () => Promise<void>): boolean {
    if (kept.timer !== undefined) return true
    const pause = FILLS_AFTER_MS[kept.asked]
    if (pause === undefined) return false
    kept.timer = setTimeout(async () => {
      kept.asked++
      try {
        await learn()
      } catch {
        // The next review asks again if there are attempts left.
      }
      kept.timer = undefined
      this.#review(place)
    }, pause)
    return true
  }

  // Orders nobody told us enough about

  #lookUp(place: string): void {
    const waiting = (this.#lookingUp ??= new Set())
    if (waiting.has(place)) return
    waiting.add(place)
    if (waiting.size > LOOK_UPS_WAITING) forgetFirst(waiting)
    if (!this.#looking) void this.#lookUpAll(waiting)
  }

  /** One after the other, and slower while the exchange does not answer. */
  async #lookUpAll(waiting: Set<string>): Promise<void> {
    this.#looking = true
    let failed = 0
    for (const place of waiting) {
      if (this.#stopped) return
      waiting.delete(place)
      const kept = this.#kept.get(place)
      const market = kept && this.#opts.market(kept.news.marketId)
      if (!kept || !market) continue
      try {
        const found = await this.#opts.order(market, kept.news.id)
        if (this.#stopped) return
        const wasMissing = kept.missing > 0
        failed = 0
        kept.missing = 0
        if (found) this.#take(found)
        else {
          kept.unknown++
          // It was open, is not any more, and did not trade lately.
          if (this.#opts.forgets && wasMissing) {
            kept.news = addNews(kept.news, {
              ...kept.news,
              state: 'cancelled',
              updatedAt: Date.now(),
            })
          }
          this.#review(place)
        }
      } catch {
        if (this.#stopped) return
        failed++
        waiting.add(place)
      }
      if (this.#stopped) return
      await new Promise<void>((resolve) => {
        const pause = LOOK_UP_EVERY_MS * 2 ** failed
        const timer = setTimeout(
          resolve,
          Math.min(pause, LOOK_UP_AT_LEAST_EVERY_MS),
        )
        this.#wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
    }
    this.#looking = false
  }

  /** Prefer the oldest finished order that is not waiting for fills. */
  #makeRoom(): void {
    if (this.#mayDrop) {
      for (const old of this.#kept.values()) {
        if (isOver(old.news.state) && old.timer === undefined)
          return this.#drop(old)
      }
    }
    this.#mayDrop = false
    this.#drop(this.#kept.values().next().value!)
  }

  #drop(kept: Kept): void {
    clearTimeout(kept.timer)
    if (kept.news.trigger) this.#triggers = null
    this.#kept.delete(placeOf(kept.news.marketId, kept.news.id))
  }
}

function replaceFills(kept: Kept, all: Array<Fill>) {
  // A trade may go by one number in a message and by another in a list.
  const fills = new Map<string, Fill>()
  for (const fill of all) fills.set(fill.id, fill)
  const total = new Total(fills.values())
  if (
    !total.filled.digits ||
    (kept.total && compare(total.filled, kept.total.filled) < 0)
  )
    return
  kept.fills = fills
  kept.total = total
}

/** Whether it was new. One that says what it cost beats one that does not. */
function addFill(kept: Kept, fill: Fill): boolean {
  const { fills } = kept
  const known =
    fills instanceof Map
      ? fills.get(fill.id)
      : fills?.id === fill.id
        ? fills
        : undefined
  if (known && (known.fee || !fill.fee)) return false
  const total = (kept.total ??= new Total())
  total.add(fill, known)
  if (fills instanceof Map) fills.set(fill.id, fill)
  else if (!fills || known) kept.fills = fill
  else
    kept.fills = new Map([
      [fills.id, fills],
      [fill.id, fill],
    ])
  kept.news.updatedAt = Math.max(kept.news.updatedAt ?? 0, fill.ts)
  return true
}

export function forgetFirst(all: Map<string, unknown> | Set<string>): void {
  all.delete(all.keys().next().value as string)
}

/**
 * Everything about an order but the moment. `wholeOrder` always writes the
 * fields in the same order, so there is no need to keep their names as well.
 */
const wordsOf = (order: AccountOrder): string =>
  JSON.stringify(
    Object.values({ ...order, market: order.market.id, updatedAt: 0 }),
  )
