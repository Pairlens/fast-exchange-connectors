// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * The four things there are to watch, each built from what an exchange file
 * says about it: candles, tickers, trades and books.
 *
 * A `Source` runs once however many are watching, and `Shared` hands what it
 * says to all of them. Whoever comes later gets what there is at once.
 */

import { isExchangeError, isTemporary } from '../errors'
import { TIMEFRAME_MS } from '../format'
import { BookKeeper, snapshot, times } from './book'
import { tell } from './hears'
import { CandleBuffer, sortCandlesAscending } from './candle-buffer'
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
  state: (state: StreamState) => void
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

export class Shared<T> {
  readonly #all = new Set<Listening<T>>()
  #stop: (() => void) | null = null
  #last: StreamState = { is: 'starting' }

  readonly #source: Source<T>
  readonly #onEmpty: () => void

  constructor(source: Source<T>, onEmpty: () => void) {
    this.#source = source
    this.#onEmpty = onEmpty
  }

  /**
   * Nobody is told anything before they have the way to stop it in their hands:
   * `const stop = watch(…, () => stop())` works.
   */
  add(hear: Hear<T>, onState?: HearState): () => void {
    const isFirst = this.#all.size === 0
    const mine: Listening<T> = { hear, onState, isIn: false }
    this.#all.add(mine)
    if (isFirst) {
      this.#stop = this.#source.start({
        say: (news) => {
          if (this.#last.is === 'refused') return
          // Whoever leaves while it goes round is not in here any more.
          for (const each of this.#all) if (each.isIn) tell(each.hear, news)
        },
        state: (state) => {
          if (state.is === 'live' && this.#last.is === 'live') return
          // One no is enough, and nothing is left running behind it.
          if (this.#last.is === 'refused') return
          this.#last = state
          if (state.is === 'refused') queueMicrotask(() => this.#halt())
          for (const each of this.#all) if (each.isIn) tell(each.onState, state)
        },
      })
    }
    queueMicrotask(() => {
      if (!this.#all.has(mine)) return
      mine.isIn = true
      tell(onState, this.#last)
      const now = this.#all.has(mine) ? this.#source.now() : null
      if (now !== null) tell(hear, now)
    })
    return () => {
      if (!this.#all.delete(mine) || this.#all.size > 0) return
      this.end()
      this.#onEmpty()
    }
  }

  end(): void {
    this.#all.clear()
    this.#halt()
  }

  #halt(): void {
    this.#stop?.()
    this.#stop = null
  }
}

/** Timers of one source, all gone when it stops. */
export function clock() {
  const timers = new Set<ReturnType<typeof setTimeout>>()
  return {
    after(ms: number, run: () => void): void {
      const timer = setTimeout(() => {
        timers.delete(timer)
        run()
      }, ms)
      timers.add(timer)
    },
    stop(): void {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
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
  const timers = clock()
  let stopped = false
  const attempt = (n: number): void => {
    ask().then(
      (answer) => {
        if (!stopped) then.got(answer)
      },
      (error: unknown) => {
        if (stopped) return
        const asked = isExchangeError(error) ? (error.retryAfterMs ?? 0) : 0
        const wait = Math.max(asked, stepOf(RETRY_MS, n))
        then.failed(error, wait)
        if (!stopped && isTemporary(error)) {
          timers.after(wait, () => attempt(n + 1))
        }
      },
    )
  }
  attempt(0)
  return () => {
    stopped = true
    timers.stop()
  }
}

/** Joins every topic of a stream, and tells its state. */
export function listen(
  deps: Deps,
  topics: Array<Topic>,
  out: Out<never>,
  on: {
    news: Listener['hear']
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

/** Two views of one candle: a candle only ever grows, so the fuller is newer. */
export function fuller(a: Candle, b: Candle): Candle {
  return b.volume >= a.volume ? b : a
}

/** Both history and live updates arrive oldest first. */
function joined(a: Array<Candle>, b: Array<Candle>): Array<Candle> {
  if (!b.length) return a
  const all: Array<Candle> = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    const next =
      j === b.length || (i < a.length && a[i].ts <= b[j].ts) ? a[i++] : b[j++]
    const last = all.length - 1
    if (last >= 0 && all[last].ts === next.ts)
      all[last] = fuller(all[last], next)
    else all.push(next)
  }
  return all
}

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
  const sum = a + b
  return Number.isInteger(sum) && Math.abs(sum) < 1e14
    ? sum
    : Number(sum.toPrecision(14))
}

/**
 * Longer candles made of short ones, oldest first. The first is left out when
 * the short ones begin in the middle of it, unless it is all there is.
 */
export function foldCandles(
  parts: Array<Candle>,
  timeframe: Timeframe,
  daysBegin?: number,
): Array<Candle> {
  const folded: Array<Candle> = []
  for (const part of parts) {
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
  const isCut = folded.length > 1 && folded[0].ts !== parts[0].ts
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

export function candleSource(
  deps: Deps,
  market: Market,
  timeframe: Timeframe,
  history: (limit: number) => Promise<Array<Candle>>,
  wanted = HISTORY,
): Source<CandleNews> {
  const buffer = new CandleBuffer(KEPT_CANDLES)
  const span = TIMEFRAME_MS[timeframe]
  const { writesQuiet } = deps.file
  const isFilledIn =
    typeof writesQuiet === 'function' ? writesQuiet(market) : writesQuiet
  /** History is in, so what is here is whole. */
  let whole = false
  /** What the stream said while history was on its way. */
  let held: Array<Candle> | null = []
  /** The stream was asked for anew, so there may be a hole before its next word. */
  let fresh = false

  return {
    now: () => (whole ? { whole: true, candles: buffer.snapshot() } : null),
    start(out) {
      let stopAsking: () => void = () => {}

      /** Lets go of what was held, after history came or failed to. */
      const release = (): Array<Candle> => {
        const candles = held ?? []
        held = null
        return candles
      }

      const load = (limit: number, since: number | null): void => {
        stopAsking()
        stopAsking = keepAsking(() => history(limit), {
          got: (candles) => {
            const reaches =
              since !== null && candles.length > 0 && candles[0].ts <= since
            // A failed attempt let through what was held already.
            const live = held === null ? buffer.snapshot() : release()
            const lastBefore = candles.at(-1)?.ts ?? 0
            if (live.length > 0 && live[0].ts <= lastBefore + span) {
              fresh = false
            }
            const all = joined(
              joined(reaches ? buffer.snapshot() : [], candles),
              live,
            )
            buffer.load(all)
            out.state({ is: 'live' })
            if (reaches && whole) {
              const news = all.filter((candle) => candle.ts >= since)
              out.say({ whole: false, candles: news })
              return
            }
            whole = true
            out.say({ whole: true, candles: buffer.snapshot() })
          },
          failed: (error) => {
            if (!isTemporary(error) && isExchangeError(error)) {
              stop()
              out.state({ is: 'refused', error })
              return
            }
            // Better the candle of this minute than nothing. History goes on
            // being asked for, and says so once it is here.
            const candles = release()
            for (const candle of candles) buffer.push(candle)
            if (candles.length > 0) out.say({ whole: false, candles })
          },
        })
      }

      const leave = listen(
        deps,
        deps.file.watchCandles?.(market, timeframe).topics ?? [],
        out,
        {
          asked: () => {
            fresh = true
          },
          news: (news) => {
            if (!('candles' in news) || news.candles.length === 0) return
            const candles = sortCandlesAscending(
              scaleCandles(news.candles, market),
            )
            if (held) {
              held = joined(held, candles)
              return
            }
            const last = buffer.last()
            if (fresh && whole && last && candles[0].ts > last.ts) {
              // Bars may have come and gone while nobody was listening.
              held = candles
              fresh = false
              const missed = Math.ceil((Date.now() - last.ts) / span) + 2
              load(Math.min(wanted, Math.max(2, missed)), last.ts)
              return
            }
            fresh = false
            const all =
              isFilledIn && last && last.ts + span < candles[0].ts
                ? [...quietBetween(last, candles[0], span), ...candles]
                : candles
            for (const candle of all) buffer.push(candle)
            out.state({ is: 'live' })
            out.say({ whole: false, candles: all })
          },
        },
      )
      const stop = () => {
        stopAsking()
        leave()
      }
      load(wanted, null)
      return stop
    },
  }
}

/** Candles an exchange does not have, made of shorter ones that it does. */
export function foldedSource(
  {
    timeframe,
    source,
    daysBegin,
  }: Record<'timeframe' | 'source', Timeframe> & { daysBegin?: number },
  of: (wanted: number) => Source<CandleNews>,
): Source<CandleNews> {
  const parts = of((HISTORY * TIMEFRAME_MS[timeframe]) / TIMEFRAME_MS[source])
  const since = (ts: number, whole: boolean): CandleNews | null => {
    const all = parts.now()?.candles
    if (!all) return null
    const from = startOf(ts, timeframe, daysBegin)
    // Only the most recent parts usually belong to the changed candle.
    let first = all.length
    while (first && all[first - 1].ts >= from) first--
    const candles = foldCandles(
      first ? all.slice(first) : all,
      timeframe,
      daysBegin,
    )
    return { whole, candles }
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
  const both = { ...before, ...now }
  const { bid, ask } = both
  if (!bid || !ask || bid < ask) return both
  if (!('bid' in now)) both.bid = null
  if (!('ask' in now)) both.ask = null
  return both
}

export function tickerSource(deps: Deps, market: Market): Source<Ticker> {
  let said: TickerNews = {}
  return {
    now: () => fullTicker(deps.file, said, market),
    start(out) {
      const stream = deps.file.watchTicker?.(market) ?? { topics: [] }
      let live = false
      const tell = (now: TickerNews): void => {
        said = now
        const ticker = fullTicker(deps.file, said, market)
        if (ticker) out.say(ticker)
      }
      const unseed = seed(deps, stream, (news) => {
        // What the stream has said already is newer, and may be only a part.
        if (!live) tell(over(said, news))
        else if (Object.keys(news).some((what) => !(what in said))) {
          tell(over(news, said))
        }
      })
      const leave = listen(deps, stream.topics, out, {
        news: (news) => {
          if (!('ticker' in news)) return
          live = true
          out.state({ is: 'live' })
          said.ts = news.ticker.ts ?? Date.now()
          tell(over(said, news.ticker))
        },
      })
      return () => {
        unseed()
        leave()
      }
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
    let quiet: ReturnType<typeof setTimeout> | null = null
    const over = (then: () => void): void => {
      clearTimeout(late)
      if (quiet) clearTimeout(quiet)
      for (const each of leave) each()
      leave.length = 0
      then()
    }
    const enough = () => over(() => resolve(found))
    const late = setTimeout(enough, PRICES_MS)
    const done = (id: string): void => {
      if (!waiting.delete(id)) return
      if (waiting.size === 0) {
        enough()
        return
      }
      if (quiet) clearTimeout(quiet)
      quiet = setTimeout(enough, NO_MORE_MS)
    }
    for (const market of markets) {
      let said: TickerNews = {}
      const hear: Listener['hear'] = (news) => {
        if ('refused' in news) done(market.id)
        if (!('ticker' in news)) return
        said = { ...said, ...news.ticker }
        const ticker = fullTicker(deps.file, said, market)
        if (ticker) found.set(market.id, ticker)
        done(market.id)
      }
      const line: Listener['line'] = (state) => {
        if (state.is === 'waiting') over(() => reject(state.error))
      }
      for (const topic of deps.file.watchTicker?.(market).topics ?? []) {
        leave.push(deps.pool(topic).listen(topic, { hear, line }))
      }
    }
    if (markets.length === 0) enough()
  })
}

/** Shows something by request while the stream has nothing to say yet. */
function seed<T>(
  deps: Deps,
  stream: Stream<T>,
  show: (answer: T) => void,
): () => void {
  let stopped = false
  if (stream.first) {
    deps.ask(stream.first).then(
      (answer) => {
        if (!stopped) show(answer)
      },
      // Only a head start. The stream is what counts.
      () => {},
    )
  }
  return () => {
    stopped = true
  }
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
  if (ordered.length > 1 && ordered[0].ts > ordered[ordered.length - 1].ts) {
    ordered.reverse()
  }
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i - 1].ts > ordered[i].ts) {
      ordered.sort((a, b) => a.ts - b.ts)
      break
    }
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
  stream: Stream<Array<Trade>>,
): Source<Array<Trade>> {
  const kept = keepTrades(market)
  return {
    now: kept.now,
    start(out) {
      const add = (news: Array<Trade>): void => {
        const trades = kept.add(news)
        if (trades.length > 0) out.say(trades)
      }
      let live = false
      const unseed = seed(deps, stream, (trades) => {
        if (!live) add(trades)
      })
      const leave = listen(deps, stream.topics, out, {
        news: (news) => {
          if (!('trades' in news)) return
          live = true
          out.state({ is: 'live' })
          add(news.trades)
        },
      })
      return () => {
        unseed()
        leave()
      }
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
  const stream: BookStream = deps.file.watchBook?.(market) ?? { topics: [] }
  const keeper = new BookKeeper(stream, market.contractSize)
  /** The last one told, which stays on screen while a hole is mended. */
  let shown: Book | null = null

  return {
    now: () => shown,
    start(out) {
      const timers = clock()
      let stopAsking: () => void = () => {}
      let asking = false
      let mending = false
      let holes = 0
      let lastHole = 0
      /** Changes that came before the whole book did. */
      let early: Array<BookNews> = []

      const show = (): void => {
        shown = keeper.top(levels)
        out.state({ is: 'live' })
        out.say(shown)
      }

      const askForWhole = (): void => {
        if (!stream.whole || asking) return
        const { whole } = stream
        asking = true
        stopAsking = keepAsking(() => deps.ask(whole), {
          got: (news) => {
            asking = false
            const waited = early
            early = []
            keeper.take({ ...news, whole: true })
            for (const each of waited) {
              if (keeper.take(each) === 'gap') {
                mend()
                return
              }
            }
            show()
          },
          failed: (error) => {
            if (isTemporary(error) || !isExchangeError(error)) return
            stop()
            out.state({ is: 'refused', error })
          },
        })
      }

      /** Throws the book away and asks for it again, slower each time. */
      const mend = (): void => {
        if (mending) return
        mending = true
        keeper.reset()
        early = []
        const now = Date.now()
        if (now - lastHole > BOOK_STEADY_MS) holes = 0
        lastHole = now
        timers.after(stepOf(BOOK_RETRY_MS, holes++), () => {
          mending = false
          if (stream.whole) askForWhole()
          else for (const topic of stream.topics) deps.pool(topic).again(topic)
        })
      }

      const leave = listen(deps, stream.topics, out, {
        asked: () => {
          keeper.reset()
          early = []
          stopAsking()
          asking = false
        },
        news: (news) => {
          if (!('book' in news) || mending) return
          const taken = keeper.take(news.book)
          if (taken === 'gap') mend()
          else if (taken === 'in') show()
          else if (stream.whole) {
            early.push(news.book)
            askForWhole()
          }
        },
      })
      const unseed = seed(deps, stream, (news) => {
        if (keeper.ready || shown) return
        shown = fullBook(news, market, levels)
        out.say(shown)
      })
      const stop = () => {
        timers.stop()
        stopAsking()
        unseed()
        leave()
      }
      return stop
    },
  }
}
