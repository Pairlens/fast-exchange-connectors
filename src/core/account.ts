// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Somebody's account at an exchange: orders, money and positions.
 *
 * Three promises. An order leaves as it was asked for or not at all. When the
 * answer to one got lost the exchange is asked what became of it, by our own
 * id, before anybody hears that it failed. And the key stays in here: it signs,
 * and it is in no message, no error and no address.
 */

import { isExchangeError, isTemporary } from '../errors'
import { askAll, sentence } from './asker'
import {
  OrderKeeper,
  addNews,
  asFirst,
  coins,
  fillsOf,
  isOver,
  joinNews,
  sumOf,
  wholeOrder,
} from './order-keeper'
import {
  UnclearOrder,
  notPassed,
  readOrder,
  shapeOf,
  walk,
  worstFromBook,
  worstShareOf,
} from './order'
import { orComplain, tell, turnOf } from './hears'
import { keepNames } from './names'
import { marketsById } from './markets'
import { keepAsking } from './watch'
import type {
  AccountFile,
  Fill,
  Look,
  OrderNews,
  OrderOut,
  Question,
  Questions,
  Refusal,
  Say,
  Topic,
  Where,
} from '../format'
import type { ExchangeError, Trouble, ErrorKind } from '../errors'
import type {
  AccountOrder,
  Balance,
  Book,
  Key,
  Leverage,
  Market,
  MarketKind,
  Order,
  Position,
} from '../types'
import type { Asker, Signer } from './asker'
import type { OrderNames } from './names'
import type { MarketLike, Stop } from './exchange'
import type { LineState, TopicPool } from './pool'
import type { Hear, HearState, StreamState } from './watch'

export type OrderAnswer =
  | {
      state: 'accepted'
      /** The exchange's number for it. */
      id: string
      /** In the asset itself, when it said so right away. */
      filled: string | null
      averagePrice: string | null
      /**
       * It took the order and not the stop or target that came along with it, and
       * this is why, in its own words. Then the position has neither.
       */
      exitsRefused: string | null
    }
  /**
   * Only of a paper account: the exchange looked it over and would have taken
   * it. Nothing was placed.
   */
  | { state: 'checked' }
  /** It is not there. `error.said` holds the exchange's words, if it had any. */
  | { state: 'refused'; error: ExchangeError }
  /**
   * Nobody could say. Look at the account before sending it again. The same id
   * is no protection: some exchanges take it a second time once an order is over.
   */
  | { state: 'unknown'; error: ExchangeError }

export type CancelAnswer =
  | { state: 'cancelled' }
  | { state: 'refused'; error: ExchangeError }
  | { state: 'unknown'; error: ExchangeError }

/** An order by the exchange's number for it, or by yours. */
export type OrderName = { id: string } | { clientOrderId: string }

export type Account = {
  readonly mode: 'live' | 'paper'

  /** A sentence when this key cannot trade, null when it can. */
  check: () => Promise<string | null>

  /** Never throws. Every way it can end is an answer. */
  placeOrder: (order: Order) => Promise<OrderAnswer>
  /**
   * A sentence when this order could not leave the way it is written, null when
   * it could. Nothing is sent, so it does as a check while somebody types. What
   * the exchange decides it does not say: whether the money is there, or whether
   * the size is too small. For that there is `market.size`.
   */
  checkOrder: (order: Order) => Promise<string | null>
  /** By the exchange's number or by yours, which takes one more question. */
  cancelOrder: (market: MarketLike, which: OrderName) => Promise<CancelAnswer>
  /** One order. Null when there is none. */
  order: (market: MarketLike, which: OrderName) => Promise<AccountOrder | null>
  /**
   * On all markets, newest first. A market this exchange's list does not have
   * is left out, here and everywhere else.
   */
  openOrders: () => Promise<Array<AccountOrder>>
  /**
   * The last ones that are over, newest first. Some exchanges only say it of
   * one market at a time, so it has to be named there. The others tell of all.
   */
  pastOrders: (market?: MarketLike) => Promise<Array<AccountOrder>>
  balances: () => Promise<Array<Balance>>
  positions: () => Promise<Array<Position>>
  leverage: (market: MarketLike) => Promise<Leverage>
  /** Leaves cross or isolated as it is unless told. */
  setLeverage: (
    market: MarketLike,
    times: number,
    more?: { isolated?: boolean },
  ) => Promise<Leverage>

  /**
   * Every order something happens to. What was open before is not told, ask
   * `openOrders` for that. While the state is anything but live something may
   * go by unheard.
   */
  watchOrders: (hear: Hear<AccountOrder>, onState?: HearState) => Stop
  watchBalances: (hear: Hear<Array<Balance>>, onState?: HearState) => Stop
  close: () => void
}

export type AccountDeps = {
  name: string
  file: AccountFile
  key: Key
  where: Where
  mode: 'live' | 'paper'
  kinds: Array<MarketKind>
  ask: Asker
  sign: Signer
  trouble: (kind: ErrorKind, message: string, more?: Trouble) => ExchangeError
  /** Anything that was thrown while asking, as an error of ours. */
  broken: (error: unknown) => ExchangeError
  /**
   * The markets of these names, and as many others as it knows. One that nobody
   * lists is missing. `isMissing` when one was, and the list may be too old.
   */
  named: (ids: Array<string>, isMissing?: boolean) => Promise<Array<Market>>
  /** It knows only those it was asked for, so any order may be of a new one. */
  isAskedEach?: boolean
  find: (which: MarketLike) => Promise<Market>
  /** Only the best of each side, unless told to bring more. */
  book: (market: Market, levels?: number) => Promise<Book>
  /** Whether an answer is a no. */
  refusal: (answer: unknown) => Refusal | null
  /** Sockets that carry nothing but this account. */
  pool: (topic: Pick<Topic, 'socket'>) => TopicPool
  onError?: (error: ExchangeError) => void
  onClose: () => void
  /** How long to wait before each look for an order whose answer got lost. */
  lookAfterMs?: Array<number>
  /** How often the open orders are asked for, next to what is told of them. */
  listEveryMs?: number
}

const LOOK_AFTER_MS = [700, 2_000, 4_000]
/** How long an answer on a connection may take, and the connection with it. */
const ANSWER_MS = 15_000
/** Several things happen to an account at once. It is asked once for them. */
const MONEY_AFTER_MS = 800
/** What a position is worth moves without a word. */
const MONEY_EVERY_MS = 30_000
/** A message can go missing, and some exchanges say that some of theirs do. */
const LIST_EVERY_MS = 60_000
/** Asked half as often after each time that nobody answered, so many times. */
const MOST_MISSES = 4
/** After something was done, for an exchange that has to be asked about it. */
const LIST_AFTER_MS = 300

type Fills = NonNullable<AccountFile['fills']>
type FillsOf = NonNullable<AccountFile['fillsOf']>
type Places<T> = Array<Question<T> | Questions<T> | Look<T>>

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

export function createAccount(deps: AccountDeps): Account {
  const { file, key, name, trouble, where } = deps
  const ownId = (id: string): string => file.ownId(id, where.broker)
  const names = keepNames()
  /** What stands for `place` when nothing may be placed. */
  const tryOut = deps.mode === 'paper' ? file.tryOut : undefined
  let closed = false

  const unreadable = (cause: unknown) =>
    trouble(
      'unreadable',
      `${name} answered in a way this version does not know`,
      { cause },
    )

  const say = async <T>(what: Say<T>): Promise<T> => {
    const { socket, frame, orElse, read } = what
    const answer = await deps.pool({ socket }).say(frame, ANSWER_MS)
    const no = deps.refusal(answer)
    if (no) {
      const { kind, said, retryAfterMs } = no
      const other = said === undefined ? null : orElse?.(said)
      if (other) return other.answer
      throw trouble(kind, sentence(name, kind), { said, retryAfterMs })
    }
    try {
      return read(answer)
    } catch (cause) {
      throw unreadable(cause)
    }
  }

  const lookUntil = <T>({ topic, read }: Look<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const over = (then: () => void) => {
        clearTimeout(timer)
        // The first word may come before we know how to leave.
        queueMicrotask(() => leave())
        then()
      }
      const fail = (error: ExchangeError) => over(() => reject(error))
      const timer = setTimeout(
        () => fail(trouble('network', `${name} did not answer in time`)),
        ANSWER_MS,
      )
      const leave = deps.pool(topic).listen(topic, {
        hear: (news) => {
          if ('refused' in news) {
            const { kind = 'refused', refused: said } = news
            fail(trouble(kind, sentence(name, kind), { said }))
            return
          }
          try {
            const found = read(news)
            if (found !== undefined) over(() => resolve(found))
          } catch (cause) {
            fail(unreadable(cause))
          }
        },
        line: (state) => {
          if (state.is === 'asked') return
          fail(state.error)
        },
      })
    })

  /** The last look at each topic. The next one asks for it anew. */
  const looks = new Map<string, Promise<void>>()

  const look = <T>(what: Look<T>): Promise<T> => {
    const { name: on } = what.topic
    const before = looks.get(on) ?? Promise.resolve()
    const mine = before.then(() => lookUntil(what))
    // Keep only the queue while it is in use, never its last answer.
    const done = () => {
      if (looks.get(on) === tail) looks.delete(on)
    }
    const tail = mine.then(done, done)
    looks.set(on, tail)
    return mine
  }

  const ask = <T>(question: Question<T> | Look<T>): Promise<T> => {
    if (closed) {
      return Promise.reject(trouble('closed', `This account was closed`))
    }
    if ('frame' in question) return say(question)
    if ('topic' in question) return look(question)
    return deps.ask(question, question.signed ? deps.sign : undefined)
  }

  const all = <T>(asks: Questions<T> | Question<T> | Look<T>): Promise<T> =>
    'asks' in asks ? askAll(ask, asks, unreadable) : ask(asks)

  const asTrouble = (error: unknown): ExchangeError =>
    isExchangeError(error)
      ? error
      : error instanceof UnclearOrder
        ? trouble('refused', error.message)
        : trouble('refused', `${name} was not asked`, { cause: error })

  /** Whether the exchange may have done it all the same. */
  const isLost = (error: unknown): boolean =>
    isExchangeError(error) &&
    !error.unsent &&
    (error.kind === 'network' || error.kind === 'unreadable')

  const isGone = (error: unknown): boolean =>
    isExchangeError(error) && error.kind === 'gone'

  /** Asks one place after the other, until one knows what this is about. */
  const askPlaces = async <T>(places: Places<T>): Promise<T> => {
    let gone: unknown = null
    for (const place of places) {
      try {
        const answer = await all(place)
        if (answer !== null) return answer
      } catch (error) {
        if (!isGone(error)) throw error
        gone ??= error
      }
    }
    throw gone ?? trouble('gone', `${name} has no such order`)
  }

  const orNothing = async (
    places: Places<OrderNews | null>,
  ): Promise<OrderNews | null> => {
    try {
      return await askPlaces(places)
    } catch (error) {
      if (isGone(error)) return null
      throw error
    }
  }

  /** For an exchange that does not say the new number with the order. */
  const whatBecame = async (
    market: Market,
    before: OrderNews,
  ): Promise<OrderNews | null> => {
    const now = await orNothing(file.became?.(before, key) ?? [])
    if (!now || now.state !== undefined || now.id === before.id) return now
    // That was only its number. The order may be younger than any list.
    const found = await findOrder(market, { id: now.id })
    return found ?? { ...now, state: 'open' }
  }

  const findOrder = async (
    market: Market,
    which: { id: string } | { ownId: string },
  ): Promise<OrderNews | null> => {
    const found = await orNothing(file.order(market, which, key))
    if (!found || found.state !== undefined) return found
    // Its trigger went off, and it goes on under another number.
    const { nowId } = found
    if (!nowId && !file.became) return found
    const now = nowId
      ? await findOrder(market, { id: nowId })
      : await whatBecame(market, found)
    return now
      ? addNews(found, asFirst(now, found.id))
      : { ...found, state: 'cancelled' }
  }

  const byId = async (
    ids: Array<string>,
    isMissing = false,
  ): Promise<ReadonlyMap<string, Market>> => {
    const markets = await deps.named(ids, isMissing)
    const { marketNames } = file
    let found: ReadonlyMap<string, Market>
    if (marketNames) {
      const all = new Map<string, Market>()
      for (const each of markets) {
        for (const other of marketNames(each)) all.set(other, each)
      }
      // Its own name wins.
      for (const each of markets) all.set(each.id, each)
      found = all
    } else found = marketsById(markets)
    // It may be too new for an old list, and what is not listed is not told.
    const isWhole = deps.isAskedEach || ids.every((id) => found.has(id))
    return isMissing || isWhole ? found : byId(ids, true)
  }

  /** Orders with what they filled at, for an exchange that says it apart. */
  const whole = async (
    news: Array<OrderNews>,
  ): Promise<Array<AccountOrder>> => {
    const listed = await byId(news.map(({ marketId }) => marketId))
    const known = news.filter(({ marketId }) => listed.has(marketId))
    const needsFills = known.some(
      ({ filled = '0', averagePrice, fee, quoteFee }) =>
        Number(filled) > 0 &&
        // What it cost is left out where only the trades say it.
        (!averagePrice || (fee === undefined && quoteFee === undefined)),
    )
    const tradesOf = fillsOf(
      file.fills && needsFills ? await ask(file.fills(key)) : [],
    )
    return known
      .map((each) =>
        wholeOrder(
          each,
          listed.get(each.marketId) as Market,
          sumOf(tradesOf(each)),
          names.nameOf(each),
        ),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  // Orders

  let isKeyFine = file.checkKey === undefined
  const check = async (): Promise<string | null> => {
    const wrong = file.checkKey ? await all(file.checkKey(key)) : null
    isKeyFine = wrong === null
    return wrong
  }

  const rules = { mode: deps.mode, name, file, ownId }
  const prepare = async (order: Order): Promise<OrderOut> => {
    const out = readOrder(order, await deps.find(order.market), rules)
    if (!isKeyFine && file.checkFirst?.(shapeOf(out))) {
      const wrong = await check()
      if (wrong) throw new UnclearOrder(wrong)
    }
    const { market, trigger } = out
    if (trigger && file.triggersByPrice) {
      notPassed(out, trigger, await deps.book(market))
    }
    // An order that cannot leave has changed nothing until here.
    if (order.leverage !== undefined) {
      out.leverage = (await changeLeverage(market, order.leverage)).to
    } else if (file.leverageOnOrder && market.kind === 'perp') {
      out.leverage = await leverage(market)
    }
    if (file.walksBook && out.type === 'market' && !trigger) {
      const book = await deps.book(market, Infinity)
      return Object.assign(out, walk(book, out, file.walksBook))
    }
    const worst = worstShareOf(file, shapeOf(out))
    if (out.type === 'market' && out.price === null && worst) {
      const share = worst.market
      out.price = worstFromBook(
        await deps.book(market),
        out.side,
        typeof share === 'number' ? share : share(market),
        market,
      )
    }
    return out
  }

  /** Asks what became of an order whose answer got lost. */
  const lookFor = async (
    out: OrderOut,
    lost: ExchangeError,
  ): Promise<OrderAnswer> => {
    if (out.trigger && file.triggersAreNameless) {
      return { state: 'unknown', error: lost }
    }
    const which = file.numberOf
      ? { id: file.numberOf(out, key, where) }
      : { ownId: out.id }
    let isThere: boolean | null = null
    for (const pause of deps.lookAfterMs ?? LOOK_AFTER_MS) {
      await wait(pause)
      if (closed) break
      try {
        const found = await findOrder(out.market, which)
        isThere = found !== null
        if (!found) continue
        if (found.state === 'refused') {
          return {
            state: 'refused',
            error: trouble('refused', `${name} said no`, {
              said: found.why ?? undefined,
            }),
          }
        }
        names.placed(out.id, found.id)
        feed.sent(found.id, out)
        const [order] = await whole([found]).catch(() => [])
        return {
          state: 'accepted',
          id: found.id,
          filled: order?.filled ?? null,
          averagePrice: order?.averagePrice ?? null,
          exitsRefused: null,
        }
      } catch {
        isThere = null
      }
    }
    // Asked, answered, and not there: it never arrived.
    const isSure = isThere === false && file.forgets !== true && !file.tellsLate
    return { state: isSure ? 'refused' : 'unknown', error: lost }
  }

  const placeOrder: Account['placeOrder'] = async (order) => {
    let question
    let out: OrderOut
    try {
      if (typeof tryOut === 'string') throw new UnclearOrder(tryOut)
      out = await prepare(order)
      if (tryOut) {
        await ask(tryOut(out, key, where))
        return { state: 'checked' }
      }
      question = file.place(out, key, where)
    } catch (error) {
      return { state: 'refused', error: asTrouble(error) }
    }
    names.sending(out.id, order.clientOrderId)
    feed.sending(out)
    try {
      const placed = await ask(question)
      names.placed(out.id, placed.id)
      feed.sent(placed.id, out)
      return {
        state: 'accepted',
        id: placed.id,
        filled: placed.filled ?? null,
        averagePrice: placed.averagePrice ?? null,
        exitsRefused: placed.exitsRefused ?? null,
      }
    } catch (error) {
      const what = asTrouble(error)
      return isLost(what)
        ? lookFor(out, what)
        : { state: 'refused', error: what }
    }
  }

  const cancelled = (): CancelAnswer => {
    feed.cancelled()
    return { state: 'cancelled' }
  }

  const checkOrder: Account['checkOrder'] = async (order) => {
    try {
      if (typeof tryOut === 'string') return tryOut
      readOrder(order, await deps.find(order.market), rules)
      return null
    } catch (error) {
      if (error instanceof UnclearOrder) return error.message
      if (isExchangeError(error) && error.kind === 'unlisted') {
        return error.message
      }
      throw error
    }
  }

  /** The way the exchange knows it, by its number wherever we have it. */
  const theirs = (by: OrderName): { id: string } | { ownId: string } => {
    if ('id' in by) return by
    const own = ownId(by.clientOrderId)
    const id = names.numberOf(own)
    return id === null ? { ownId: own } : { id }
  }

  const cancelOrder: Account['cancelOrder'] = async (which, by) => {
    if (tryOut) {
      const error = trouble('gone', `${name} keeps no orders on paper`)
      return { state: 'refused', error }
    }
    let market: Market
    let id: string
    try {
      market = await deps.find(which)
      const order = theirs(by)
      if ('id' in order) id = order.id
      else {
        const found = await findOrder(market, order)
        if (!found) throw trouble('gone', `${name} has no such order`)
        id = found.id
      }
    } catch (error) {
      // Only looked for so far, so it is as it was.
      return { state: 'refused', error: asTrouble(error) }
    }
    try {
      await askPlaces(file.cancel(market, id, key))
      return cancelled()
    } catch (error) {
      const what = asTrouble(error)
      if (!isLost(what) && !isGone(what)) {
        return { state: 'refused', error: what }
      }
      try {
        const found = await findOrder(market, { id })
        if (isGone(what)) {
          // It may wait under the number it got when its trigger went off.
          const { state, nowId = id } = found ?? {}
          if (state !== 'open' || nowId === id) {
            return { state: 'refused', error: what }
          }
          await askPlaces(file.cancel(market, nowId, key))
          return cancelled()
        }
        if (found?.state === 'open') return { state: 'refused', error: what }
        if (found) return cancelled()
      } catch {
        // Then nobody knows.
      }
      return { state: isGone(what) ? 'refused' : 'unknown', error: what }
    }
  }

  const cannot = (what: string) =>
    trouble('refused', `${name} does not say its ${what}`)

  const pastOf = async (
    which: MarketLike | undefined,
  ): Promise<Questions<Array<OrderNews>> | Look<Array<OrderNews>>> => {
    if (file.pastOrders) return file.pastOrders(key, deps.kinds)
    if (!file.pastOrdersOf) throw cannot('past orders')
    if (which) return file.pastOrdersOf(await deps.find(which), key)
    throw trouble(
      'refused',
      `${name} tells past orders one market at a time, and none was named`,
    )
  }

  const balances = (): Promise<Array<Balance>> =>
    all(file.balances(key, deps.kinds))

  const leverage: Account['leverage'] = async (which) => {
    const market = await deps.find(which)
    if (!file.leverage) throw cannot('leverage')
    return all(file.leverage(market, key))
  }

  /** What it will be then, and what is left for an order to say. */
  const changeLeverage = async (
    which: MarketLike,
    times: number,
    more?: { isolated?: boolean },
  ): Promise<{ to: Leverage; isSet: boolean }> => {
    const market = await deps.find(which)
    if (!file.setLeverage) {
      throw trouble('refused', `${name} takes no leverage`)
    }
    const { maxLeverage = Infinity } = market
    if (!Number.isInteger(times) || times < 1 || times > maxLeverage) {
      throw trouble(
        'refused',
        `Leverage on ${market.id} is a whole number from 1 to ${maxLeverage}`,
      )
    }
    const now = file.leverage ? await all(file.leverage(market, key)) : null
    const usual = file.leverageIsolates ?? now?.isolated ?? false
    const to = { times, isolated: more?.isolated ?? usual }
    if (!to.isolated && file.leverageIsolates) {
      throw trouble(
        'refused',
        `A position that shares the money of the account has no leverage of its own on ${name}`,
      )
    }
    if (to.isolated && file.onlyCross) {
      throw trouble(
        'refused',
        `Positions on ${name} share the money of the account here`,
      )
    }
    if (file.isolatesAll && now && to.isolated !== now.isolated) {
      throw trouble(
        'refused',
        `Isolated or cross is a setting of the whole account on ${name}, so it is changed there`,
      )
    }
    if (now?.times === times && now.isolated === to.isolated) {
      return { to, isSet: true }
    }
    // It is a setting of the real account.
    if (tryOut) return { to, isSet: true }
    const steps = file.setLeverage(market, to, now)
    for (const step of steps) await ask(step)
    return { to, isSet: steps.length > 0 }
  }

  const setLeverage: Account['setLeverage'] = async (...args) => {
    const { to, isSet } = await changeLeverage(...args)
    if (isSet) return to
    throw trouble(
      'refused',
      `A position with money of its own gets its leverage from the order that opens it on ${name}, so there is nothing to set before`,
    )
  }

  const feed = createFeed({
    ...deps,
    balances,
    byId,
    nameOf: names.nameOf,
    findOrder,
    topics: tryOut ? [] : file.watch(key),
    ...(file.streamsOpenOrders || tryOut
      ? {}
      : { openOrders: () => all(file.openOrders(key)) }),
    ...(file.fills ? { fills: () => ask((file.fills as Fills)(key)) } : {}),
    ...(file.fillsOf
      ? {
          fillsOf: (market: Market, id: string) =>
            ask((file.fillsOf as FillsOf)(market, id, key)),
        }
      : {}),
  })

  return {
    mode: deps.mode,
    check,
    placeOrder,
    checkOrder,
    cancelOrder,
    order: async (which, by) => {
      const market = await deps.find(which)
      if (tryOut) return null
      const found = await findOrder(market, theirs(by))
      return found && ((await whole([found]))[0] ?? null)
    },
    openOrders: async () =>
      tryOut ? [] : whole(joinNews(await all(file.openOrders(key)))),
    pastOrders: async (which) => {
      if (tryOut) return []
      const rows = await all(await pastOf(which))
      return whole(
        joinNews(rows.reverse()).filter(({ state }) => isOver(state)),
      )
    },
    balances,
    positions: async () => {
      if (!file.positions) throw cannot('positions')
      if (tryOut) return []
      // A list that has to come first is on its way meanwhile.
      const listing = deps.named([])
      listing.catch(() => {})
      const held = await all(file.positions(key))
      await listing
      const listed = await byId(held.map(({ marketId }) => marketId))
      return held.flatMap(({ marketId, size, ...position }) => {
        const market = listed.get(marketId)
        if (!market) return []
        const held = coins(String(size).replace('-', ''), market)
        return [{ market, ...position, size: held }]
      })
    },
    leverage,
    setLeverage,
    watchOrders: feed.watchOrders,
    watchBalances: feed.watchBalances,
    close: () => {
      if (closed) return
      closed = true
      feed.close()
      deps.onClose()
    },
  }
}

type FeedDeps = AccountDeps & {
  /** None where nothing ever happens to an order, or where it is not told. */
  topics: Array<Topic>
  balances: () => Promise<Array<Balance>>
  byId: (
    ids: Array<string>,
    isMissing?: boolean,
  ) => Promise<ReadonlyMap<string, Market>>
  nameOf: OrderNames['nameOf']
  findOrder: (
    market: Market,
    which: { id: string },
  ) => Promise<OrderNews | null>
  /** Left out where the list comes by itself. */
  openOrders?: () => Promise<Array<OrderNews>>
  fills?: () => Promise<Array<Fill>>
  fillsOf?: (market: Market, id: string) => Promise<Array<Fill>>
}

/** Listens to an account for as long as somebody wants to hear about it. */
function createFeed(deps: FeedDeps) {
  const { file, topics, fills, fillsOf } = deps
  /** Its open orders are all there is to go by. */
  const isAsked = file.asksEveryMs !== undefined && !!deps.openOrders
  const listEveryMs = deps.listEveryMs ?? file.asksEveryMs ?? LIST_EVERY_MS
  const orders = new Set<Hear<AccountOrder>>()
  const money = new Set<Hear<Array<Balance>>>()
  const states = new Set<HearState>()
  let state: StreamState = { is: 'starting' }
  let running: {
    stop: Stop
    keeper: OrderKeeper
    askForMoney: (after: number) => void
    /** Something was done just now. */
    look: () => void
    /** Its market may be younger than our list. */
    know: (market: Market) => void
  } | null = null

  const turn = (now: StreamState): void => {
    if (now.is === 'live' && state.is === 'live') return
    state = now
    for (const each of states) each(now)
  }

  const start = (): void => {
    let stopped = false
    let listed: ReadonlyMap<string, Market> = new Map()
    // Markets learned by this account stay out of the exchange's shared list.
    const learned = new Map<string, Market>()
    const known = (id: string) => learned.get(id) ?? listed.get(id)
    const leave: Array<Stop> = []
    /** What the exchange has said yes to, on this connection. */
    const joined = new Set<string>()
    let asking: ReturnType<typeof setTimeout> | null = null
    let askingAt = 0
    let broken: LineState | null = null

    const keeper = new OrderKeeper({
      market: (id) => known(id) ?? null,
      nameOf: deps.nameOf,
      order: (market, id) => deps.findOrder(market, { id }),
      ...(fills ? { fills } : {}),
      ...(fillsOf ? { fillsOf } : {}),
      linksLater: file.linksLater,
      follows: file.became !== undefined,
      forgets: file.forgets !== undefined,
      say: (order) => {
        for (const hear of orders) tell(hear, order)
        if (isAsked) askForMoney(MONEY_AFTER_MS)
      },
    })

    const askForMoney = (after: number): void => {
      if (stopped) return
      const at = Date.now() + after
      // An account that never rests is asked all the same.
      if (asking && askingAt <= at) return
      if (asking) clearTimeout(asking)
      askingAt = at
      asking = setTimeout(() => {
        asking = null
        if (money.size === 0) return
        deps
          .balances()
          .then(
            (all) => {
              if (stopped) return
              for (const hear of money) tell(hear, all)
            },
            (error) => {
              if (isExchangeError(error)) tell(deps.onError, error)
            },
          )
          .finally(() => {
            if (!asking) askForMoney(MONEY_EVERY_MS)
          })
      }, after)
    }

    let listing: ReturnType<typeof setTimeout> | null = null
    /** How often in a row nobody answered. */
    let misses = 0
    const learn = async (news: Array<{ marketId: string }>): Promise<void> => {
      if (!deps.isAskedEach) return
      const ids = news.map(({ marketId }) => marketId)
      if (ids.every(known)) return
      for (const [id, market] of await deps.byId(ids)) learned.set(id, market)
    }

    /** What came in while a market was looked up, one after the other. */
    let learning: Promise<void> | null = null
    const knowing = (
      news: Array<{ marketId: string }>,
      then: () => void,
    ): void => {
      if (
        !deps.isAskedEach ||
        (!learning && news.every(({ marketId }) => known(marketId)))
      ) {
        then()
        return
      }
      const mine: Promise<void> = (learning ?? Promise.resolve())
        .then(() => learn(news))
        // The next list of open orders asks for it again.
        .catch(() => {})
        .then(() => {
          if (learning === mine) learning = null
          if (!stopped) then()
        })
      learning = mine
    }

    /** What is open now, for what no message said. */
    const askForList = (after: number): void => {
      if (!deps.openOrders || stopped) return
      if (listing) clearTimeout(listing)
      const mine = setTimeout(() => {
        const ask = async (): Promise<Array<OrderNews>> => {
          const open = (await deps.openOrders?.()) ?? []
          await learn(open)
          return open
        }
        ask()
          .then(
            (open) => {
              if (listing !== mine) return
              misses = 0
              // Nobody tells of one that is over, so it is looked up at once.
              if (isAsked) keeper.back()
              keeper.takeList(open)
              if (isAsked) turn({ is: 'live' })
            },
            // Where it is told as well, it says so there.
            (error) => {
              if (listing === mine && isAsked) missed(error)
            },
          )
          .finally(() => {
            if (listing === mine) askForList(listEveryMs * 2 ** misses)
          })
      }, after)
      listing = mine
    }

    const missed = (error: unknown): void => {
      if (isExchangeError(error) && !isTemporary(error)) {
        end()
        turn({ is: 'refused', error })
        return
      }
      misses = Math.min(misses + 1, MOST_MISSES)
      const retryInMs = listEveryMs * 2 ** misses
      turn({
        is: 'waiting',
        retryInMs,
        error: deps.broken(error),
        since: 0,
      })
    }

    const listen = (): void => {
      if (isAsked) askForList(0)
      else if (topics.length === 0) turn({ is: 'live' })
      for (const topic of topics) {
        leave.push(
          deps.pool(topic).listen(topic, {
            hear: (news) => {
              if (stopped) return
              if ('refused' in news) {
                end()
                const error = deps.trouble(
                  news.kind ?? 'refused',
                  `${deps.name} will not send what happens to this account`,
                  { said: news.refused },
                )
                turn({ is: 'refused', error })
                return
              }
              if ('joined' in news) {
                joined.add(topic.name)
                if (joined.size === topics.length) {
                  turn({ is: 'live' })
                  askForList(0)
                }
              } else if ('orders' in news) {
                knowing(news.orders, () => {
                  if (news.whole) keeper.takeList(news.orders)
                  else {
                    keeper.takeOrders(news.orders, news.fills)
                    askForMoney(MONEY_AFTER_MS)
                  }
                })
              } else if ('fills' in news) {
                knowing(news.fills, () => {
                  keeper.takeFills(news.fills, news.whole)
                  if (!news.whole) askForMoney(MONEY_AFTER_MS)
                })
              }
            },
            line: (line) => {
              if (stopped) return
              if (line.is === 'asked') {
                joined.delete(topic.name)
                keeper.back()
                return
              }
              joined.delete(topic.name)
              // One connection carries several of them and breaks once.
              if (line === broken) return
              broken = line
              turn(line)
            },
          }),
        )
      }
    }

    const end = (): void => {
      stopped = true
      if (asking) clearTimeout(asking)
      if (listing) clearTimeout(listing)
      keeper.stop()
      for (const each of leave) each()
      leave.length = 0
    }

    // An order says its market by name only, so the list comes first. It is used
    // for as long as somebody listens, so an old one will not do.
    leave.push(
      keepAsking(() => deps.byId([], true), {
        got: (all) => {
          listed = all
          learned.clear()
          listen()
          askForMoney(0)
        },
        failed: (error, retryInMs) =>
          turn(turnOf(deps.broken(error), retryInMs)),
      }),
    )
    running = {
      stop: end,
      keeper,
      askForMoney,
      look: () => {
        if (isAsked && listing) askForList(LIST_AFTER_MS)
      },
      know: (market) => learned.set(market.id, market),
    }
  }

  const watch = <T>(
    all: Set<Hear<T>>,
    hear: Hear<T>,
    onState?: HearState,
  ): Stop => {
    // The same function twice is two that listen.
    const each: Hear<T> = (news) => hear(news)
    const say = orComplain(onState, deps.onError)
    let isIn = false
    const eachState: HearState = (now) => {
      if (isIn) tell(say, now)
    }
    all.add(each)
    states.add(eachState)
    if (running) running.askForMoney(0)
    else {
      state = { is: 'starting' }
      start()
    }
    // Whoever listens has the way to stop it in their hands by then.
    queueMicrotask(() => {
      isIn = states.has(eachState)
      eachState(state)
    })
    return () => {
      all.delete(each)
      states.delete(eachState)
      if (orders.size + money.size > 0) return
      running?.stop()
      running = null
    }
  }

  return {
    sending: (order: OrderOut) => {
      running?.know(order.market)
      running?.keeper.sending(order)
    },
    sent: (id: string, order: OrderOut) => {
      running?.keeper.sent(id, order)
      running?.look()
    },
    cancelled: () => running?.look(),
    watchOrders: (hear: Hear<AccountOrder>, onState?: HearState) =>
      watch(orders, hear, onState),
    watchBalances: (hear: Hear<Array<Balance>>, onState?: HearState) =>
      watch(money, hear, onState),
    close: () => {
      orders.clear()
      money.clear()
      states.clear()
      running?.stop()
      running = null
    },
  }
}
