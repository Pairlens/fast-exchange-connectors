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

import { wait } from './time'
import { isExchangeError, isFinal } from '../errors'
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
import { keep, type Recent } from './names'
import { marketsById } from './markets'
import { keepAsking, refuseWatch } from './watch'
import type {
  AccountFile,
  Look,
  OrderNews,
  OrderOut,
  Placed,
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
  unreadable: (cause: unknown) => ExchangeError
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
/** How many names to remember in each direction. */
const STORED_NAMES = 5_000

type Places<T> = Array<Question<T> | Questions<T> | Look<T>>

function accepted(
  id: string,
  order?: Placed | AccountOrder,
  exitsRefused?: string,
): OrderAnswer {
  return {
    state: 'accepted',
    id,
    filled: order?.filled ?? null,
    averagePrice: order?.averagePrice ?? null,
    exitsRefused: exitsRefused ?? null,
  }
}

/** Whether the exchange may have done it all the same. */
const isLost = ({ kind, unsent }: ExchangeError): boolean =>
  !unsent && (kind === 'network' || kind === 'unreadable')

const refused = (error: ExchangeError) => ({ state: 'refused' as const, error })

const idsOf = (all: Array<{ marketId: string }>) =>
  all.map(({ marketId }) => marketId)

export function createAccount(deps: AccountDeps): Account {
  const { file, key, name, trouble, where, unreadable } = deps
  const ownId = (id: string): string => file.ownId(id, where.broker)
  // The client id, the spelling used on the wire and the exchange's order
  // number can all be different. An account that only reads needs none of these.
  let given: Recent | undefined
  let numbers: Recent | undefined
  let ours: Recent | undefined
  function nameOf({
    id,
    ownId,
  }: Pick<OrderNews, 'id' | 'ownId'>): string | null {
    const own = ownId ?? ours?.get(id)
    return own === undefined ? null : (given?.get(own) ?? own)
  }
  /** What stands for `place` when nothing may be placed. */
  const tryOut = deps.mode === 'paper' ? file.tryOut : undefined
  let closed = false
  function closedError() {
    return trouble('closed', 'This account was closed')
  }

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

  const lookUntil = async <T>({ topic, read }: Look<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let leave: Stop | undefined
    try {
      return await new Promise<T>((resolve, reject) => {
        timer = setTimeout(
          () => reject(trouble('network', `${name} did not answer in time`)),
          ANSWER_MS,
        )
        leave = deps.pool(topic).listen(topic, {
          hear: (news) => {
            if ('refused' in news) {
              const { kind = 'refused', refused: said } = news
              return reject(trouble(kind, sentence(name, kind), { said }))
            }
            try {
              const found = read(news)
              if (found !== undefined) resolve(found)
            } catch (cause) {
              reject(unreadable(cause))
            }
          },
          line: (state) => {
            if (state.is === 'waiting') reject(state.error)
          },
        })
      })
    } finally {
      // Also runs when the reply arrived inside listen or the pool was closed.
      clearTimeout(timer)
      leave?.()
    }
  }

  /** The last look at each topic. The next one asks for it anew. */
  let looks: Map<string, Promise<void>> | undefined

  const look = <T>(what: Look<T>): Promise<T> => {
    const { name: on } = what.topic
    const queue = (looks ??= new Map())
    const mine = (queue.get(on) ?? Promise.resolve()).then(() =>
      lookUntil(what),
    )
    // Keep only the queue while it is in use, never its last answer.
    const done = () => {
      if (queue.get(on) === tail) queue.delete(on)
    }
    const tail = mine.then(done, done)
    queue.set(on, tail)
    return mine
  }

  const ask = <T>(question: Question<T> | Look<T>): Promise<T> => {
    if (closed) {
      return Promise.reject(closedError())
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

  /** Asks one place after the other, until one knows what this is about. */
  const askPlaces = async <T>(
    places: Places<T>,
    required = true,
  ): Promise<T | null> => {
    let gone: unknown = null
    for (const place of places) {
      try {
        const answer = await all(place)
        if (answer !== null) return answer
      } catch (error) {
        if (!isExchangeError(error) || error.kind !== 'gone') throw error
        gone ??= error
      }
    }
    if (required) throw gone ?? trouble('gone', `${name} has no such order`)
    return null
  }

  const findOrder = async (
    market: Market,
    which: { id: string } | { ownId: string },
  ): Promise<OrderNews | null> => {
    const found = await askPlaces(file.order(market, which, key), false)
    if (!found || found.state !== undefined) return found
    // Its trigger went off, and it goes on under another number.
    let now: OrderNews | null
    if (found.nowId) now = await findOrder(market, { id: found.nowId })
    else {
      if (!file.became) return found
      now = await askPlaces(file.became(found, key), false)
      // Some exchanges give only the number. That order may be younger than any list.
      if (now && now.state === undefined && now.id !== found.id)
        now = (await findOrder(market, { id: now.id })) ?? {
          ...now,
          state: 'open',
        }
    }
    return now
      ? addNews(found, asFirst(now, found.id))
      : { ...found, state: 'cancelled' }
  }

  const byId = async (
    ids: Array<string>,
    isMissing = false,
  ): Promise<ReadonlyMap<string, Market>> => {
    const markets = await deps.named(ids, isMissing)
    const found = marketsById(markets, file.marketNames)
    // It may be too new for an old list, and what is not listed is not told.
    return isMissing || deps.isAskedEach || ids.every((id) => found.has(id))
      ? found
      : byId(ids, true)
  }

  /** Orders with what they filled at, for an exchange that says it apart. */
  const whole = async (
    news: Array<OrderNews>,
  ): Promise<Array<AccountOrder>> => {
    const listed = await byId(idsOf(news))
    const known = news.filter(({ marketId }) => listed.has(marketId))
    const needsFills =
      file.fills &&
      known.some(
        ({ filled = '0', averagePrice, fee, quoteFee }) =>
          Number(filled) > 0 &&
          // What it cost is left out where only the trades say it.
          (!averagePrice || (fee === undefined && quoteFee === undefined)),
      )
    const tradesOf =
      file.fills && needsFills ? fillsOf(await ask(file.fills(key))) : null
    return known
      .map((each) =>
        wholeOrder(
          each,
          listed.get(each.marketId) as Market,
          tradesOf ? sumOf(tradesOf(each)) : null,
          nameOf(each),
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
    const { market, trigger, type } = out
    if (trigger && file.triggersByPrice) {
      notPassed(out, trigger, await deps.book(market))
    }
    // An order that cannot leave has changed nothing until here.
    if (order.leverage !== undefined) {
      out.leverage = (await changeLeverage(market, order.leverage)).to
    } else if (file.leverageOnOrder && market.kind === 'perp') {
      out.leverage = await leverage(market)
    }
    if (type !== 'market') return out
    if (file.walksBook && !trigger) {
      const book = await deps.book(market, Infinity)
      return Object.assign(out, walk(book, out, file.walksBook))
    }
    if (out.price === null && file.worstPrice) {
      const worst = worstShareOf(file, shapeOf(out))
      if (!worst) return out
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

  function placed(out: OrderOut, id: string): void {
    keep((numbers ??= new Map()), out.id, id, STORED_NAMES)
    keep((ours ??= new Map()), id, out.id, STORED_NAMES)
    feed?.keeper.sent(id, out)
    feed?.look()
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
    let absent = false
    for (const pause of deps.lookAfterMs ?? LOOK_AFTER_MS) {
      await wait(pause)
      if (closed) break
      try {
        const found = await findOrder(out.market, which)
        absent = found === null
        if (!found) continue
        if (found.state === 'refused') {
          return refused(
            trouble('refused', `${name} said no`, {
              said: found.why ?? undefined,
            }),
          )
        }
        placed(out, found.id)
        const [order] = await whole([found]).catch(() => [])
        return accepted(found.id, order)
      } catch {
        absent = false
      }
    }
    // Asked, answered, and not there: it never arrived.
    const isSure = absent && file.forgets !== true && !file.tellsLate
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
      return refused(asTrouble(error))
    }
    keep((given ??= new Map()), out.id, order.clientOrderId, STORED_NAMES)
    // An id used again stands for a new order whose number is not yet known.
    // Drop the iterator too. The map can stay below capacity indefinitely.
    if (numbers?.delete(out.id)) numbers.oldest = undefined
    feed?.know(out.market)
    feed?.keeper.sending(out)
    try {
      const answer = await ask(question)
      placed(out, answer.id)
      return accepted(answer.id, answer, answer.exitsRefused)
    } catch (error) {
      const what = asTrouble(error)
      return isLost(what) ? lookFor(out, what) : refused(what)
    }
  }

  const cancelled = (): CancelAnswer => {
    feed?.look()
    return { state: 'cancelled' }
  }

  const checkOrder: Account['checkOrder'] = async (order) => {
    try {
      if (typeof tryOut === 'string') return tryOut
      readOrder(order, await deps.find(order.market), rules)
      return null
    } catch (error) {
      if (
        error instanceof UnclearOrder ||
        (isExchangeError(error) && error.kind === 'unlisted')
      ) {
        return error.message
      }
      throw error
    }
  }

  /** The way the exchange knows it, by its number wherever we have it. */
  const theirs = (by: OrderName): { id: string } | { ownId: string } => {
    if ('id' in by) return by
    const own = ownId(by.clientOrderId)
    const id = numbers?.get(own)
    return id === undefined ? { ownId: own } : { id }
  }

  const cancelOrder: Account['cancelOrder'] = async (which, by) => {
    if (tryOut) {
      return refused(trouble('gone', `${name} keeps no orders on paper`))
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
      return refused(asTrouble(error))
    }
    try {
      await askPlaces(file.cancel(market, id, key))
      return cancelled()
    } catch (error) {
      const what = asTrouble(error)
      const gone = what.kind === 'gone'
      if (!gone && !isLost(what)) {
        return refused(what)
      }
      try {
        const found = await findOrder(market, { id })
        if (gone) {
          // It may wait under the number it got when its trigger went off.
          const { state, nowId = id } = found ?? {}
          if (state !== 'open' || nowId === id) {
            return refused(what)
          }
          await askPlaces(file.cancel(market, nowId, key))
          return cancelled()
        }
        if (found?.state === 'open') return refused(what)
        if (found) return cancelled()
      } catch {
        // Then nobody knows.
      }
      return { state: gone ? 'refused' : 'unknown', error: what }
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
    // Practice orders must never change a real account setting.
    if (tryOut || (now?.times === times && now.isolated === to.isolated))
      return { to, isSet: true }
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

  // Opening the feed is optional. Only allocate its listeners and connections
  // when the account is first watched.
  const topics = tryOut ? [] : file.watch(key)
  let feed: ReturnType<typeof createFeed> | undefined
  function listen() {
    if (closed) {
      const deny = (_: unknown, onState?: HearState) =>
        refuseWatch(orComplain(onState, deps.onError), closedError())
      return { watchOrders: deny, watchBalances: deny }
    }
    return (feed ??= createFeed())
  }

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
      const listed = await byId(idsOf(held))
      return held.flatMap(({ marketId, size, ...position }) => {
        const market = listed.get(marketId)
        if (!market) return []
        const held = coins(String(size).replace('-', ''), market)
        return [{ market, ...position, size: held }]
      })
    },
    leverage,
    setLeverage,
    watchOrders: (hear, onState) => listen().watchOrders(hear, onState),
    watchBalances: (hear, onState) => listen().watchBalances(hear, onState),
    close: () => {
      if (closed) return
      closed = true
      feed?.close()
      deps.onClose()
    },
  }

  // Only a watched account needs shared state and connections.
  function createFeed() {
    const askOpenOrders = !file.streamsOpenOrders && !tryOut
    /** Its open orders are all there is to go by. */
    const isAsked = file.asksEveryMs !== undefined && askOpenOrders
    const listEveryMs = deps.listEveryMs ?? file.asksEveryMs ?? LIST_EVERY_MS
    type Listener<T> = { hear: Hear<T>; say?: HearState }
    const orders = new Set<Listener<AccountOrder>>()
    const money = new Set<Listener<Array<Balance>>>()
    const states = new Set<{ say?: HearState }>()
    let state: StreamState = { is: 'starting' }
    const turn = (now: StreamState): void => {
      if (now.is === 'live' && state.is === 'live') return
      state = now
      for (const each of states) tell(each.say, now)
    }

    let stopped = false
    let listed: ReadonlyMap<string, Market> | undefined
    // Markets learned by this account stay out of the exchange's shared list.
    let learned: Map<string, Market> | undefined
    const known = (id: string) => learned?.get(id) ?? listed?.get(id)
    function remember(id: string, market: Market) {
      if (known(id) !== market) (learned ??= new Map()).set(id, market)
    }

    const leave: Array<Stop> = []
    /** What the exchange has said yes to, on this connection. */
    const joined = new Set<string>()
    let asking: ReturnType<typeof setTimeout> | null = null
    let askingAt = 0
    let broken: LineState | null = null

    const keeper = new OrderKeeper({
      market: (id) => known(id) ?? null,
      nameOf,
      order: (market, id) => findOrder(market, { id }),
      fills: file.fills && (() => ask(file.fills!(key))),
      fillsOf:
        file.fillsOf && ((market, id) => ask(file.fillsOf!(market, id, key))),
      linksLater: file.linksLater,
      follows: file.became !== undefined,
      forgets: file.forgets !== undefined,
      say: (order) => {
        for (const { hear } of orders) tell(hear, order)
        if (isAsked) askForMoney(MONEY_AFTER_MS)
      },
    })

    const askForMoney = (after: number): void => {
      if (stopped || !money.size) return
      const at = Date.now() + after
      // An account that never rests is asked all the same.
      if (asking && askingAt <= at) return
      if (asking) clearTimeout(asking)
      askingAt = at
      asking = setTimeout(async () => {
        asking = null
        if (!money.size) return
        try {
          const all = await balances()
          if (!stopped) for (const { hear } of money) tell(hear, all)
        } catch (error) {
          if (isExchangeError(error)) tell(deps.onError, error)
        }
        if (!asking) askForMoney(MONEY_EVERY_MS)
      }, after)
    }

    let listing: ReturnType<typeof setTimeout> | null = null
    /** How often in a row nobody answered. */
    let misses = 0
    const learn = async (news: Array<{ marketId: string }>): Promise<void> => {
      if (!deps.isAskedEach) return
      const ids = idsOf(news)
      if (ids.every(known)) return
      for (const [id, market] of await byId(ids)) remember(id, market)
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
      if (!askOpenOrders || stopped) return
      if (listing) clearTimeout(listing)
      const mine = setTimeout(async () => {
        let open: Array<OrderNews>
        try {
          open = await all(file.openOrders(key))
          await learn(open)
        } catch (error) {
          if (listing !== mine || stopped) return
          if (isAsked) missed(error)
          if (listing === mine) askForList(listEveryMs * 2 ** misses)
          return
        }
        if (listing !== mine || stopped) return
        misses = 0
        // Nobody tells of one that is over, so it is looked up at once.
        if (isAsked) keeper.back()
        keeper.takeList(open)
        if (isAsked) turn({ is: 'live' })
        if (listing === mine) askForList(listEveryMs)
      }, after)
      listing = mine
    }

    const missed = (error: unknown): void => {
      if (isFinal(error)) {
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

    const join = (): void => {
      if (isAsked) askForList(0)
      else if (topics.length === 0) turn({ is: 'live' })
      for (const topic of topics) {
        leave.push(
          deps.pool(topic).listen(topic, {
            hear: (news) => {
              if (stopped) return
              if ('refused' in news) {
                end()
                const error = trouble(
                  news.kind ?? 'refused',
                  `${name} will not send what happens to this account`,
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
              joined.delete(topic.name)
              if (line.is === 'asked') {
                keeper.back()
                return
              }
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
      keepAsking(() => byId([], true), {
        got: (all) => {
          listed = all
          learned = undefined
          join()
          askForMoney(0)
        },
        failed: (error, retryInMs) =>
          turn(turnOf(deps.broken(error), retryInMs)),
      }),
    )
    const watch = <T>(
      all: Set<Listener<T>>,
      hear: Hear<T>,
      onState?: HearState,
    ): Stop => {
      // The same function twice is two that listen.
      const each: Listener<T> = { hear }
      all.add(each)
      states.add(each)
      if (states.size > 1) askForMoney(0)
      // Whoever listens has the way to stop it in their hands by then.
      queueMicrotask(() => {
        if (!all.has(each)) return
        each.say = orComplain(onState, deps.onError)
        tell(each.say, state)
      })
      return () => {
        all.delete(each)
        if (!states.delete(each) || states.size) return
        feed = undefined
        end()
      }
    }

    return {
      keeper,
      look: () => {
        if (isAsked && listing) askForList(LIST_AFTER_MS)
      },
      know: (market: Market) => remember(market.id, market),
      watchOrders: (hear: Hear<AccountOrder>, onState?: HearState) =>
        watch(orders, hear, onState),
      watchBalances: (hear: Hear<Array<Balance>>, onState?: HearState) =>
        watch(money, hear, onState),
      close: () => {
        orders.clear()
        money.clear()
        states.clear()
        feed = undefined
        end()
      },
    }
  }
}
