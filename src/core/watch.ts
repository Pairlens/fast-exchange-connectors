// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * The four things there are to watch, each built from what an exchange file
 * says about it: candles, tickers, trades and books.
 *
 * A `Source` runs once however many are watching, and `Shared` hands what it
 * says to all of them. Whoever comes later gets what there is at once.
 */

import { firstAt } from './bars'
import { isExchangeError, isTemporary, isFinal } from '../errors'
import { TIMEFRAME_MS } from '../format'
import { BookKeeper, significant, snapshot, times } from './book'
import { poll, repeat } from './asked'
import { chronological } from './pages'
import { tell, turnOf } from './hears'
import type {
  BookNews,
  BookStream,
  ExchangeFile,
  Stream,
  TickerNews,
  Topic,
} from '../format'
import type {
  Book,
  Candle,
  CandleNews,
  Market,
  Ticker,
  Timeframe,
  Trade,
} from '../types'
import type { ErrorKind, ExchangeError } from '../errors'
import type { Asker } from './asker'
import type { Listener, TopicPool } from './pool'

export type StreamState =
  /** Asked for, and nothing has come yet. */
  | { is: 'starting' }
  | { is: 'live' }
  /**
   * The connection is gone, and the next try is after this long. `since` is
   * when it was last heard, and 0 when it never was.
   */
  | { is: 'waiting'; retryInMs: number; error: ExchangeError; since: number }
  /** The exchange will not send this. It is not asked again. */
  | { is: 'refused'; error: ExchangeError }

export type Out<T> = {
  say: (news: T) => void
  /** A frame without an explicit state means the stream is live. */
  state: (state?: StreamState) => void
}

export type Source<T> = {
  start: (out: Out<T>) => () => void
  /** What somebody who comes later is told first. */
  now: () => T | null
}

export type Hear<T> = (news: T) => void
export type HearState = (state: StreamState) => void

export type Deps = {
  file: ExchangeFile
  ask: Asker
  pool: (topic: Topic) => TopicPool
  refused: (said: string, kind?: ErrorKind) => ExchangeError
  /** Anything that was thrown while asking, as an error of ours. */
  broken: (error: unknown) => ExchangeError
}

export const HISTORY = 300
/** The most candles kept, and so the most a newcomer is given. */
export const KEPT_CANDLES = 1000
/** Enough to know a trade again that an exchange sends twice after a reconnect. */
const KEPT_TRADE_IDS = 500
const KEPT_TRADES = 100
const RETRY_MS = [2_500, 5_000, 10_000, 20_000, 40_000, 60_000]
/** A book that keeps losing its place is not asked for faster than this. */
const BOOK_RETRY_MS = [0, 1_000, 2_000, 5_000, 15_000, 30_000]
/** How long a book has to hold before a hole in it counts as the first again. */
const BOOK_STEADY_MS = 60_000

type Listening<T> = {
  hear: Hear<T>
  onState?: HearState
  /** Was told what there is. Until then nothing is told in between. */
  isIn: boolean
}

export type Shared<T> = {
  add: (hear: Hear<T>, onState?: HearState) => () => void
  end: () => void
}

export function share<T>(source: Source<T>, onEmpty: () => void): Shared<T> {
  const all = new Set<Listening<T>>()
  let stop: (() => void) | undefined
  let last: StreamState = { is: 'starting' }

  function halt() {
    stop?.()
    stop = undefined
  }

  function end() {
    all.clear()
    halt()
  }

  return {
    end,
    /**
     * Nobody is told anything before they have the way to stop it in their hands:
     * `const stop = watch(…, () => stop())` works.
     */
    add(hear: Hear<T>, onState?: HearState): () => void {
      const isFirst = all.size === 0
      const mine: Listening<T> = { hear, onState, isIn: false }
      all.add(mine)
      if (isFirst) {
        stop = source.start({
          say: (news) => {
            if (last.is === 'refused') return
            // Whoever leaves while it goes round is not in here any more.
            for (const each of all) if (each.isIn) tell(each.hear, news)
          },
          state: (state) => {
            if (last.is === 'live' && (!state || state.is === 'live')) return
            state ??= { is: 'live' }
            // One no is enough, and nothing is left running behind it.
            if (last.is === 'refused') return
            last = state
            if (state.is === 'refused') queueMicrotask(halt)
            for (const each of all) if (each.isIn) tell(each.onState, state)
          },
        })
      }
      queueMicrotask(() => {
        if (!all.has(mine)) return
        mine.isIn = true
        tell(onState, last)
        const now = all.has(mine) ? source.now() : null
        if (now !== null) tell(hear, now)
      })
      return () => {
        if (!all.delete(mine) || all.size > 0) return
        end()
        onEmpty()
      }
    },
  }
}

const stepOf = (steps: Array<number>, attempt: number): number =>
  steps[Math.min(attempt, steps.length - 1)]

/**
 * Asks until there is an answer, slower each time. Gives up only on an answer
 * that would be the same tomorrow.
 */
export function keepAsking<T>(
  ask: () => Promise<T>,
  then: {
    got: (answer: T) => void
    /** `retryInMs` means nothing for an error that will not pass. */
    failed: (error: unknown, retryInMs: number) => void
  },
): () => void {
  let tries = 0
  return repeat(
    ask,
    (answer) => {
      then.got(answer)
    },
    (error) => {
      const asked = isExchangeError(error) ? (error.retryAfterMs ?? 0) : 0
      const wait = Math.max(asked, stepOf(RETRY_MS, tries++))
      then.failed(error, wait)
      if (isTemporary(error)) return wait
    },
  )
}

export function refuseWatch(say: HearState, error: ExchangeError) {
  let stopped = false
  queueMicrotask(() => {
    if (!stopped) tell(say, { is: 'refused', error })
  })
  return () => {
    stopped = true
  }
}

/** A watch that has to find a market or open an account first. */
export function watchWhen<T>(
  find: () => Promise<T>,
  start: (found: T) => () => void,
  say: HearState,
  broken: (error: unknown) => ExchangeError,
  pending: Set<() => void>,
) {
  let stop: (() => void) | undefined
  function cancel() {
    pending.delete(cancel)
    stop?.()
  }
  // Looking up a key can itself close the account.
  pending.add(cancel)
  queueMicrotask(() => {
    if (pending.has(cancel)) say({ is: 'starting' })
  })
  stop = keepAsking(find, {
    got: (found) => {
      pending.delete(cancel)
      stop = start(found)
    },
    failed: (error, retryInMs) => {
      const state = turnOf(broken(error), retryInMs)
      if (state.is === 'refused') cancel()
      say(state)
    },
  })
  if (!pending.has(cancel)) stop()
  return cancel
}

/** Joins every topic of a stream, and tells its state. */
export function listen<T>(
  deps: Deps,
  { topics, first }: Stream<T>,
  out: Out<never>,
  on: {
    news: Listener['hear']
    /** A head start while the stream has nothing to say. */
    first?: (answer: T) => void
    /** Everything has been asked for anew on a fresh connection. */
    asked?: () => void
  },
): () => void {
  let stopped = false
  const leave: Array<() => void> = []
  const stop = () => {
    stopped = true
    for (const each of leave) each()
    leave.length = 0
  }
  if (first && on.first) {
    deps.ask(first).then(
      (answer) => {
        if (!stopped) on.first?.(answer)
      },
      () => {},
    )
  }
  for (const topic of topics) {
    if (stopped) break
    leave.push(
      deps.pool(topic).listen(topic, {
        hear: (news) => {
          if (stopped) return
          if ('refused' in news) {
            stop()
            const error = deps.refused(news.refused, news.kind)
            out.state({ is: 'refused', error })
            return
          }
          on.news(news)
        },
        line: (state) => {
          if (stopped) return
          if (state.is === 'asked') on.asked?.()
          else out.state(state)
        },
      }),
    )
  }
  return stop
}

// Candles

export function scaleCandles(
  candles: Array<Candle>,
  market: Market,
): Array<Candle> {
  if (market.contractSize === 1) return candles
  return candles.map((candle) => ({
    ...candle,
    volume: times(candle.volume, market.contractSize),
  }))
}

/** Weeks begin on a Monday, and the first day of 1970 was a Thursday. */
const FIRST_MONDAY = 4 * TIMEFRAME_MS['1d']

/**
 * When the candle began that this moment is in. `daysBegin` is for an exchange
 * whose days do not begin at midnight UTC.
 */
export function startOf(
  ts: number,
  timeframe: Timeframe,
  daysBegin = 0,
): number {
  const span = TIMEFRAME_MS[timeframe]
  // A day that begins in the evening is the next one already.
  const day = daysBegin > 0 ? daysBegin - TIMEFRAME_MS['1d'] : 0
  if (timeframe === '1M') {
    const date = new Date(ts - day)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) + day
  }
  const first = timeframe === '1w' ? FIRST_MONDAY + day : day
  return Math.floor((ts - first) / span) * span + first
}

/** A sum in 14 significant digits. Whole amounts that already fit need no rounding. */
export function addVolume(a: number, b: number): number {
  return significant(a + b)
}

/**
 * Longer candles made of short ones, oldest first. The first is left out when
 * the short ones begin in the middle of it, unless it is all there is.
 */
export function foldCandles(
  parts: ReadonlyArray<Candle>,
  timeframe: Timeframe,
  daysBegin?: number,
  first = 0,
): Array<Candle> {
  const folded: Array<Candle> = []
  for (let i = first; i < parts.length; i++) {
    const part = parts[i]
    const ts = startOf(part.ts, timeframe, daysBegin)
    const last = folded.at(-1)
    if (last?.ts !== ts) {
      folded.push({ ...part, ts })
      continue
    }
    last.high = Math.max(last.high, part.high)
    last.low = Math.min(last.low, part.low)
    last.close = part.close
    last.volume = addVolume(last.volume, part.volume)
  }
  const isCut = folded.length > 1 && folded[0].ts !== parts[first].ts
  return isCut ? folded.slice(1) : folded
}

/** The candles of a quiet time, for an exchange that writes them down too. */
export function quietBetween(
  last: Candle,
  next: Candle,
  span: number,
): Array<Candle> {
  const candles: Array<Candle> = []
  const { close } = last
  for (
    let ts = last.ts + span;
    ts < next.ts && candles.length < KEPT_CANDLES;
    ts += span
  ) {
    candles.push({
      ts,
      open: close,
      high: close,
      low: close,
      close,
      volume: 0,
    })
  }
  return candles
}

// Only foldCandles reads the live buffer directly. A listener always
// receives a separate array, even if it is the first one to arrive.
export type CandleParts = Source<CandleNews> & {
  view: () => ReadonlyArray<Candle> | null
}

/** Candles an exchange does not have, made of shorter ones that it does. */
export function foldedSource(
  {
    timeframe,
    source,
    daysBegin,
  }: Record<'timeframe' | 'source', Timeframe> & { daysBegin?: number },
  of: (wanted: number) => CandleParts,
): Source<CandleNews> {
  const parts = of((HISTORY * TIMEFRAME_MS[timeframe]) / TIMEFRAME_MS[source])
  const since = (ts: number, whole: boolean): CandleNews | null => {
    const all = parts.view()
    if (!all) return null
    const from = startOf(ts, timeframe, daysBegin)
    const first = firstAt(all, from)
    return { whole, candles: foldCandles(all, timeframe, daysBegin, first) }
  }
  return {
    now: () => since(0, true),
    start: (out) =>
      parts.start({
        state: out.state,
        say: ({ whole, candles }) => {
          // Without the ones before it a part would look like the whole.
          if (candles.length === 0) return
          const news = since(whole ? 0 : candles[0].ts, whole)
          if (news) out.say(news)
        },
      }),
  }
}

// Tickers

/** A whole ticker from what an exchange said, or null while there is no price. */
export function fullTicker(
  { dayInCoins }: Pick<ExchangeFile, 'dayInCoins'>,
  said: TickerNews,
  market: Market | null,
): Ticker | null {
  const { last, dayAgo, volume24h, openInterest } = said
  if (last === undefined || !(last > 0)) return null
  const units = market?.contractSize ?? 1
  return {
    bid: said.bid ?? null,
    ask: said.ask ?? null,
    high24h: said.high24h ?? null,
    low24h: said.low24h ?? null,
    volume24h:
      units !== 1 && !dayInCoins && volume24h != null
        ? times(volume24h, units)
        : (volume24h ?? null),
    quoteVolume24h: said.quoteVolume24h ?? null,
    change24h:
      dayAgo !== undefined && dayAgo > 0
        ? ((last - dayAgo) / dayAgo) * 100
        : (said.change24h ?? null),
    mark: said.mark ?? null,
    index: said.index ?? null,
    funding: said.funding ?? null,
    openInterest:
      units !== 1 && openInterest != null
        ? times(openInterest, units)
        : (openInterest ?? null),
    ts: said.ts ?? Date.now(),
    last,
  }
}

/**
 * What was said before, and over it what is said now. Some only say the side of
 * the book that changed. When the other one does not go with it any more, the
 * price has moved on from there, and nobody knows where to yet.
 */
function over(before: TickerNews, now: TickerNews): TickerNews {
  // Only the accumulator is ours. A shared REST answer may have other readers.
  const both = Object.assign(before, now)
  const { bid, ask } = both
  if (!bid || !ask || bid < ask) return both
  if (!('bid' in now)) both.bid = null
  if (!('ask' in now)) both.ask = null
  return both
}

export function tickerSource(deps: Deps, market: Market): Source<Ticker> {
  const { file } = deps
  let said: TickerNews = {}
  let price: Ticker | null = null
  return {
    now: () => (file.asksEveryMs ? price : fullTicker(file, said, market)),
    start(out) {
      function tell(now: TickerNews) {
        said = now
        price = fullTicker(file, now, market)
        if (price) out.say(price)
      }
      if (file.asksEveryMs) {
        const question = file.ticker?.(market)
        return question
          ? poll(deps, market, 'ticker', () => deps.ask(question), tell, out)
          : () => {}
      }
      const stream = file.watchTicker?.(market) ?? { topics: [] }
      let live = false
      return listen(deps, stream, out, {
        first: (news) => {
          // What the stream has said already is newer, and may be only a part.
          if (!live) tell(over(said, news))
          else if (Object.keys(news).some((what) => !(what in said))) {
            tell(over({ ...news }, said))
          }
        },
        news: (news) => {
          if (!('ticker' in news)) return
          live = true
          out.state()
          said.ts = news.ticker.ts ?? Date.now()
          tell(over(said, news.ticker))
        },
      })
    },
  }
}

/** Prices come within a moment, and some markets have none to tell. */
const NO_MORE_MS = 500
const PRICES_MS = 10_000

/** Listens until every market has said its price, or no more of them do. */
export function hearPrices(
  deps: Deps,
  markets: Array<Market>,
): Promise<Map<string, Ticker>> {
  return new Promise((resolve, reject) => {
    const found = new Map<string, Ticker>()
    const waiting = new Set(markets.map(({ id }) => id))
    const leave: Array<() => void> = []
    let quiet: ReturnType<typeof setTimeout> | undefined
    const over = (error?: ExchangeError): void => {
      clearTimeout(late)
      clearTimeout(quiet)
      for (const each of leave) each()
      leave.length = 0
      if (error) reject(error)
      else resolve(found)
    }
    const enough = () => over()
    const late = setTimeout(enough, PRICES_MS)
    const done = (id: string): void => {
      if (!waiting.delete(id)) return
      if (waiting.size === 0) {
        enough()
        return
      }
      clearTimeout(quiet)
      quiet = setTimeout(enough, NO_MORE_MS)
    }
    for (const market of markets) {
      const said: TickerNews = {}
      const hear: Listener['hear'] = (news) => {
        if ('refused' in news) done(market.id)
        if (!('ticker' in news)) return
        Object.assign(said, news.ticker)
        const ticker = fullTicker(deps.file, said, market)
        if (ticker) found.set(market.id, ticker)
        done(market.id)
      }
      const line: Listener['line'] = (state) => {
        if (state.is === 'waiting') over(state.error)
      }
      for (const topic of deps.file.watchTicker?.(market).topics ?? []) {
        leave.push(deps.pool(topic).listen(topic, { hear, line }))
      }
    }
    if (markets.length === 0) enough()
  })
}

// Trades

/**
 * Oldest first and in coins. One order may trade with several in the same
 * moment, so a list that came newest first is turned round before it is sorted.
 */
export function readTrades(
  trades: Array<Trade>,
  { contractSize }: Market,
  known?: Set<string>,
): Array<Trade> {
  const ordered = known
    ? trades.filter(({ id }) => !known.has(id))
    : trades.slice()
  if (ordered.length > 1) {
    if (ordered[0].ts > ordered[ordered.length - 1].ts) ordered.reverse()
    chronological(ordered)
  }
  return contractSize === 1
    ? ordered
    : ordered.map((trade) => ({
        ...trade,
        size: times(trade.size, contractSize),
      }))
}

/** The last trades, and which of those that come in are new. */
export function keepTrades(market: Market) {
  const known = new Set<string>()
  // A Set iterator sees later additions. It never runs out as we keep 500.
  const oldest = known.values()
  const recent: Array<Trade> = []
  // In a full ring the next slot also holds the oldest retained trade.
  let first = 0
  return {
    now: () =>
      recent.length > 0
        ? recent.slice(first).concat(recent.slice(0, first))
        : null,
    add(news: Array<Trade>): Array<Trade> {
      const trades = readTrades(news, market, known)
      for (const trade of trades) {
        known.add(trade.id)
        recent[first] = trade
        first = (first + 1) % KEPT_TRADES
      }
      while (known.size > KEPT_TRADE_IDS) {
        known.delete(oldest.next().value as string)
      }
      return trades
    },
  }
}

export function tradeSource(
  deps: Deps,
  market: Market,
  stream?: Stream<Array<Trade>>,
): Source<Array<Trade>> {
  const kept = keepTrades(market)
  return {
    now: kept.now,
    start(out) {
      const add = (news: Array<Trade>): void => {
        const trades = kept.add(news)
        if (trades.length > 0) out.say(trades)
      }
      if (!stream) {
        const question = deps.file.trades?.(market)
        return question
          ? poll(deps, market, 'trades', () => deps.ask(question), add, out)
          : () => {}
      }
      let live = false
      return listen(deps, stream, out, {
        first: (trades) => {
          if (!live) add(trades)
        },
        news: (news) => {
          if (!('trades' in news)) return
          live = true
          out.state()
          add(news.trades)
        },
      })
    },
  }
}

// Books

/** A whole book by request. */
export function fullBook(news: BookNews, market: Market, levels: number): Book {
  return snapshot(news, market.contractSize, levels)
}

export function bookSource(
  deps: Deps,
  market: Market,
  levels: number,
): Source<Book> {
  const stream: BookStream | null = deps.file.asksEveryMs
    ? null
    : (deps.file.watchBook?.(market) ?? { topics: [] })
  /** The last one told, which stays on screen while a hole is mended. */
  let shown: Book | null = null

  return {
    now: () => shown,
    start(out) {
      if (!stream)
        return poll(
          deps,
          market,
          'book',
          () => deps.ask(deps.file.book(market)),
          (news) => {
            shown = fullBook(news, market, levels)
            out.say(shown)
          },
          out,
        )
      const keeper = new BookKeeper(stream, market.contractSize)
      let stopAsking: (() => void) | undefined
      let mending: ReturnType<typeof setTimeout> | undefined
      let holes = 0
      let lastHole = 0
      /** Changes that came before the whole book did. */
      let early: Array<BookNews> = []

      const show = (): void => {
        shown = keeper.top(levels)
        out.state()
        out.say(shown)
      }

      const askForWhole = (): void => {
        if (!stream.whole || stopAsking) return
        const { whole } = stream
        stopAsking = keepAsking(() => deps.ask(whole), {
          got: (news) => {
            stopAsking = undefined
            const waited = early
            early = []
            if (keeper.take({ ...news, whole: true }) === 'gap') return mend()
            for (const each of waited)
              if (keeper.take(each) === 'gap') return mend()
            show()
          },
          failed: (error) => {
            if (!isFinal(error)) return
            stop()
            out.state({ is: 'refused', error })
          },
        })
      }

      /** Throws the book away and asks for it again, slower each time. */
      const mend = (): void => {
        keeper.reset()
        early = []
        const now = Date.now()
        if (now - lastHole > BOOK_STEADY_MS) holes = 0
        lastHole = now
        mending = setTimeout(
          () => {
            mending = undefined
            if (stream.whole) askForWhole()
            else
              for (const topic of stream.topics) deps.pool(topic).again(topic)
          },
          stepOf(BOOK_RETRY_MS, holes++),
        )
      }

      const leave = listen(deps, stream, out, {
        first: (news) => {
          if (keeper.ready || shown) return
          shown = fullBook(news, market, levels)
          out.say(shown)
        },
        asked: () => {
          // A new connection supplies its own snapshot. An older repair
          // timer must neither hide that snapshot nor subscribe us twice.
          clearTimeout(mending)
          mending = undefined
          keeper.reset()
          early = []
          stopAsking?.()
          stopAsking = undefined
        },
        news: (news) => {
          if (!('book' in news) || mending !== undefined) return
          const taken = keeper.take(news.book)
          if (taken === 'gap') mend()
          else if (taken === 'in') show()
          else if (stream.whole) {
            early.push(news.book)
            askForWhole()
          }
        },
      })
      const stop = () => {
        clearTimeout(mending)
        stopAsking?.()
        leave()
      }
      return stop
    },
  }
}
