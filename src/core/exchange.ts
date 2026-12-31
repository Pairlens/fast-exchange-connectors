// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * An exchange somebody can use: a file that describes one, brought to life.
 */

import { ExchangeError, asExchangeError, isExchangeError } from '../errors'
import { TIMEFRAME_MS } from '../format'
import { webNetwork, webRequests } from '../network'
import { askAll, createAsker } from './asker'
import { askedBook, askedCandles, askedTicker, askedTrades } from './asked'
import { TopicPool } from './pool'
import { times } from './book'
import { brokerTrouble } from './broker'
import { orComplain, starting, tell, turnOf } from './hears'
import { marketsById, namedMarket } from './markets'
import type { Listing } from './markets'
import { createOutcomes } from './outcomes'
import { pagesBack } from './pages'
import { tradedSource } from './traded'
import {
  Shared,
  bookSource,
  candleSource,
  foldCandles,
  foldedSource,
  fullBook,
  fullTicker,
  hearPrices,
  keepAsking,
  readTrades,
  scaleCandles,
  tickerSource,
  tradeSource,
} from './watch'
import type { ErrorKind } from '../errors'
import type { Account } from './account'
import type { Asker } from './asker'
import type { Host, OwnWay } from './connect'
import type {
  Ask,
  Asks,
  ExchangeFile,
  PageHears,
  SocketAddress,
  Topic,
  Where,
} from '../format'
import type { Network, RequestNetwork } from '../network'
import type {
  Book,
  Broker,
  Candle,
  CandleNews,
  EventsWanted,
  FundingRate,
  Key,
  Market,
  MarketKind,
  PastFundingRate,
  PastOpenInterest,
  PredictionEvent,
  Ticker,
  Timeframe,
  Trade,
} from '../types'
import type { Hear, HearState, Source } from './watch'

/**
 * A list of markets, when it came, and which of the exchange's addresses gave
 * it: some of them are several exchanges with markets of their own.
 */
export type KeptMarkets = { list: Array<Market>; at: number; from: string }

export type ExchangeOptions<BrokerField extends string = string> = {
  /** How to reach the internet. What the platform has built in when left out. */
  network?: Network
  /** The country the user declared, as two letters. */
  region?: string | null
  /** The exchange's own test network or demo account. */
  paper?: boolean
  /** Only these kinds of markets. Everything it has when left out. */
  kinds?: Array<MarketKind>
  /**
   * Marks every order as one that came through your app, for the broker,
   * referral or builder programme of this exchange. Left out nothing marks
   * them, and there is no mark of ours.
   *
   * What it is made of depends on the exchange, and one that documents no way
   * takes none. On Hyperliquid and Polymarket such a mark can cost the user a
   * fee on top, so tell them. See docs/brokers.md.
   */
  broker?: [BrokerField] extends [never] ? never : Broker<BrokerField>
  /**
   * The list of markets as it was the last time, so nothing waits for a new
   * one. A new one is still fetched when this is older than an hour, and only
   * one older than a week is waited for. It may still be on its way, out of a
   * file or a browser's storage.
   */
  markets?: KeptMarkets | Promise<KeptMarkets | null>
  /** Hears about every new list, to keep it for the next start. */
  onMarkets?: (kept: KeptMarkets) => void
  /**
   * What the exchange calls an outcome, for an app that has names of its own for
   * them. Null when nobody knows. It may have to look, and then it is asked
   * again whenever that failed.
   */
  outcomeId?: (name: string) => string | null | Promise<string | null>
  /** Levels on each side of a book. 500 when left out. */
  bookLevels?: number
  /** The time between a ping and its answer, in milliseconds. */
  onLatency?: (ms: number) => void
  /**
   * Something went wrong that nobody was waiting for, such as a watch without
   * an `onState` that was refused. That one goes to the console otherwise.
   */
  onError?: (error: ExchangeError) => void
}

/**
 * A market by what it trades. A perpetual is told from coins by what it is
 * settled in, so without `settle` this is the spot market, on every exchange
 * that has one.
 */
export type MarketName = { base: string; quote: string; settle?: string }

/** One outcome, by the exchange's own name for it: the `id` of its market. */
export type OutcomeName = { outcome: string }

/** A market from the list, or its name to look it up. */
export type MarketLike = Market | MarketName | OutcomeName

/** Ends a watch. Calling it twice does no harm. */
export type Stop = () => void

/**
 * What can be asked of an exchange, by the name of the function. What is not
 * here all of them have.
 */
export type Abilities = Readonly<
  Record<
    | 'markets'
    | 'events'
    | 'candles'
    | 'ticker'
    | 'tickers'
    | 'book'
    | 'trades'
    | 'fundingRates'
    | 'pastFundingRates'
    | 'openInterest'
    | 'pastOpenInterest'
    | 'watchCandles'
    | 'watchTicker'
    | 'watchTrades'
    | 'watchBook'
    | 'connect',
    boolean
  >
>

export type Exchange<KeyField extends string = string> = {
  readonly id: string
  readonly name: string
  /** The kinds of markets it was opened for. */
  readonly kinds: ReadonlyArray<MarketKind>
  readonly timeframes: Array<Timeframe>
  /**
   * What it can do from here: less in a web page than in an app, and an account
   * may depend on the country. The other functions are there all the same, and
   * a `refused` or `needs-app` error is what they answer. Where a web page may
   * watch and not ask, it needs the market from somewhere else, such as a
   * server of yours: `watchBook` takes a whole `Market` too.
   */
  readonly has: Abilities

  /**
   * Everything it lists. A list older than an hour still answers at once, and a
   * new one is fetched meanwhile for the next time. The array is yours. Its
   * market records are shared and should be treated as read-only.
   */
  markets: () => Promise<Array<Market>>
  /** One market. An `unlisted` error when it does not have it. */
  market: (name: MarketName | OutcomeName) => Promise<Market>
  /**
   * What there is to bet on, the best first. What it says of each outcome is
   * enough for a list. Everything about one is in its `market`.
   */
  events: (
    wanted: EventsWanted,
    limit?: number,
  ) => Promise<Array<PredictionEvent>>

  /**
   * Oldest first. `before` and `after` are moments. With `after` they begin with
   * the one of that moment, and without a `limit` you get all since. Where
   * little happens those are few. Without `after` such a market is asked about
   * further and further back, until there are as many as `limit`.
   *
   * With `canWait` everything else that waits for its turn goes first: good for
   * the small lines of a long list, so that a chart somebody opens meanwhile
   * does not stand behind all of them.
   */
  candles: (
    market: MarketLike,
    timeframe: Timeframe,
    range?: {
      limit?: number
      before?: number
      after?: number
      canWait?: boolean
    },
  ) => Promise<Array<Candle>>
  ticker: (market: MarketLike) => Promise<Ticker>
  /** Every market at once, by the exchange's own names. */
  tickers: () => Promise<Map<string, Ticker>>
  book: (market: MarketLike) => Promise<Book>
  trades: (market: MarketLike) => Promise<Array<Trade>>
  fundingRates: () => Promise<Array<FundingRate>>
  /** Oldest first. */
  pastFundingRates: (
    market: MarketLike,
    limit?: number,
  ) => Promise<Array<PastFundingRate>>
  /** How much of one contract is held now. */
  openInterest: (market: MarketLike) => Promise<PastOpenInterest>
  /** One for each of the last hours, oldest first. */
  pastOpenInterest: (
    market: MarketLike,
    hours?: number,
  ) => Promise<Array<PastOpenInterest>>

  watchCandles: (
    market: MarketLike,
    timeframe: Timeframe,
    hear: Hear<CandleNews>,
    onState?: HearState,
  ) => Stop
  watchTicker: (
    market: MarketLike,
    hear: Hear<Ticker>,
    onState?: HearState,
  ) => Stop
  watchTrades: (
    market: MarketLike,
    hear: Hear<Array<Trade>>,
    onState?: HearState,
  ) => Stop
  watchBook: (market: MarketLike, hear: Hear<Book>, onState?: HearState) => Stop

  /**
   * Somebody's account. On the test network when this exchange is `paper`. A
   * `key` error when the key cannot be one, before anything is asked with it.
   *
   * A function is asked for the key before the first thing somebody wants from
   * the account, and what it throws is why it cannot be used.
   *
   * `region` is where the account was opened, for an exchange that is several
   * companies: a key of one is nobody at the others. The exchange's own when
   * left out.
   */
  // Written as a method so that an exchange with any key is an `Exchange`.
  connect(account: {
    key: Key<KeyField> | (() => Promise<Key<KeyField>>)
    region?: string
  }): Account

  /** Somebody declared another country. Connections move when that matters. */
  setRegion: (region: string | null) => void
  /** Closes everything. Nothing can be asked of this one afterwards. */
  close: () => void
}

const HOUR_MS = 3_600_000
/** Too much has changed since then to show it. */
const WEEK_MS = 7 * 24 * HOUR_MS
/** A market nobody knows makes the list be fetched again, at most this often. */
const LIST_AGAIN_MS = 60_000
const DEFAULT_CANDLES = 300
const DEFAULT_EVENTS = 40

/** From the last one on that began by then: it says what the price was. */
function since(candles: Array<Candle>, after = -Infinity): Array<Candle> {
  // The pages are sorted. Most reads want the whole list.
  let low = 0
  let high = candles.length
  if (after === -Infinity) return candles
  while (low < high) {
    const mid = (low + high) >>> 1
    if (candles[mid].ts <= after) low = mid + 1
    else high = mid
  }
  return low > 1 ? candles.slice(low - 1) : candles
}

type LiveMethod =
  'watchCandles' | 'watchTicker' | 'watchTrades' | 'watchBook' | 'connect'

/** One request at a time or many together, without sockets or an account. */
export type MarketReader = Omit<Exchange, LiveMethod>
export type ReaderOptions = Omit<
  ExchangeOptions,
  'network' | 'broker' | 'onLatency' | 'onError'
> & {
  network?: RequestNetwork
}

/**
 * The same public reads as createExchange, for a page that never opens a
 * connection. Check has.ticker and has.tickers where prices only stream.
 */
export function createMarketReader<
  KeyField extends string,
  BrokerField extends string,
>(
  file: ExchangeFile<KeyField, BrokerField>,
  options?: ReaderOptions,
): MarketReader
export function createMarketReader(
  file: ExchangeFile,
  options: ReaderOptions = {},
): MarketReader {
  return open(file, options, options.network ?? webRequests)
}

export function createExchange<
  KeyField extends string,
  BrokerField extends string,
>(
  given: ExchangeFile<KeyField, BrokerField>,
  options?: ExchangeOptions<BrokerField>,
): Exchange<KeyField>
export function createExchange(
  given: ExchangeFile,
  options: ExchangeOptions = {},
): Exchange {
  const network = options.network ?? webNetwork
  return open(given, options, network, (host) =>
    startLive(host, options, network),
  ) as Exchange
}

function open(
  given: ExchangeFile,
  options: ReaderOptions & Pick<ExchangeOptions, 'broker'>,
  network: RequestNetwork,
  live?: (host: LiveOptions) => ReturnType<typeof startLive>,
): MarketReader {
  const file = options.paper ? { ...given, ...given.atPractice } : given
  const kinds = options.kinds ?? file.kinds
  const bookLevels = options.bookLevels ?? 500
  const where: Where = {
    region: options.region ?? null,
    paper: options.paper ?? false,
    broker: options.broker ?? null,
  }
  let closed = false

  const trouble = (
    kind: ConstructorParameters<typeof ExchangeError>[0],
    message: string,
    more?: ConstructorParameters<typeof ExchangeError>[3],
  ) => new ExchangeError(kind, file.id, message, more)

  const broken = (error: unknown): ExchangeError =>
    asExchangeError(error, file.id, `${file.name} could not be reached`)

  const request = createAsker({ file, network, where: () => where })
  const ask: Asker = (question, sign) =>
    closed
      ? Promise.reject(trouble('closed', `${file.name} was closed`))
      : request(question, sign)

  if (options.paper && file.rest(where) === null) {
    throw trouble('refused', `${file.name} has no test network`)
  }

  if (where.broker) {
    const why = brokerTrouble(file.name, file.account?.broker, where.broker)
    if (why) throw trouble('refused', why)
  }

  const unreadable = (cause: unknown) =>
    trouble(
      'unreadable',
      `${file.name} answered in a way this version does not know`,
      { cause },
    )

  // Markets

  /** By where they came from: in another country that may be another one. */
  const lists = new Map<string, Listing>()
  const listing = new Map<string, Promise<Array<Market>>>()
  const listHome = () => file.rest(where) ?? ''
  const listed = () => lists.get(listHome()) ?? null

  const keep = (kept: KeptMarkets | null) => {
    if (kept && !lists.has(kept.from)) {
      lists.set(kept.from, { list: kept.list.slice(), at: kept.at })
    }
  }
  let keeping: Promise<void> | null = null
  if (options.markets instanceof Promise) {
    keeping = options.markets.then(keep, () => {})
  } else keep(options.markets ?? null)

  const fetchMarkets = (): Promise<Array<Market>> => {
    if (!file.markets) {
      const why = `${file.name} has more markets than it lists. Look for its events, or for one outcome`
      return Promise.reject(trouble('refused', why))
    }
    const from = listHome()
    const there = listing.get(from)
    if (there) return there
    const fetching = Promise.all(
      file.markets(kinds, !!network.isWebPage).map((each) => ask(each)),
    )
      .then((parts) => {
        const list = parts.flat()
        const at = Date.now()
        lists.set(from, { list, at })
        if (options.onMarkets)
          tell(options.onMarkets, { list: list.slice(), at, from })
        return list
      })
      .finally(() => listing.delete(from))
    listing.set(from, fetching)
    return fetching
  }

  /** The list, and a new one first when it is older than this. */
  const marketsWithin = async (ms: number): Promise<Array<Market>> => {
    await keeping
    const here = listed()
    const age = Date.now() - (here?.at ?? 0)
    if (here && age <= HOUR_MS) return here.list
    const fresh = fetchMarkets()
    // An old list beats none.
    const best = here ? fresh.catch(() => here.list) : fresh
    return here && age <= ms ? here.list : best
  }
  const markets = () => marketsWithin(WEEK_MS)

  /** By country as well, as the list is. */
  const outcomesAt = new Map<string, ReturnType<typeof createOutcomes>>()
  const outcomes = () => {
    const from = listHome()
    const there = outcomesAt.get(from)
    if (there) return there
    const made = createOutcomes(
      (file.outcomes?.named ?? []).map(
        (place) => (ids) => askAll(ask, place(ids), unreadable),
      ),
    )
    outcomesAt.set(from, made)
    return made
  }

  const nameOf = (name: MarketName | OutcomeName) => {
    if ('outcome' in name) return name.outcome
    const { base, quote, settle } = name
    return settle ? `${base}/${quote}:${settle}` : `${base}/${quote}`
  }

  const unlisted = (name: MarketName | OutcomeName) => {
    const nothing = `${file.name} does not have ${nameOf(name)}`
    const other = isOfCoins(name) ? namedMarket(listed(), name, false) : null
    return trouble(
      'unlisted',
      other
        ? `${nothing} on spot. It has ${nameOf(other)}, which needs its settle`
        : nothing,
    )
  }

  /** On an exchange that has both, a name without `settle` means coins. */
  const isOfCoins = (name: MarketName | OutcomeName): name is MarketName =>
    !('outcome' in name) && !name.settle && kinds.includes('spot')

  const { outcomeId = (name: string) => name } = options

  /** The market in the list we have. */
  const known = (name: MarketName | OutcomeName): Market | null => {
    if ('outcome' in name) {
      const id = outcomeId(name.outcome)
      if (!(id instanceof Promise)) {
        return id === null ? null : outcomes().known(id)
      }
      // `market` asks as well, and hears why it failed.
      id.catch(() => {})
      return null
    }
    return namedMarket(listed(), name, isOfCoins(name))
  }

  const market = async (name: MarketName | OutcomeName): Promise<Market> => {
    if ('outcome' in name) {
      const id = await outcomeId(name.outcome)
      const [here] = id === null ? [] : await outcomes().find([id])
      if (here) return here
      throw unlisted(name)
    }
    if (!listed()) await keeping
    const here = known(name)
    const age = Date.now() - (listed()?.at ?? 0)
    if (here) {
      // Fresh prices do not wait for a fresh list.
      if (age > HOUR_MS) void markets().catch(() => {})
      return here
    }
    if (age > LIST_AGAIN_MS) {
      await fetchMarkets()
      const found = known(name)
      if (found) return found
    }
    throw unlisted(name)
  }

  /** Those of these names that it has, or its whole list where it has one. */
  const byIds = (
    ids: Array<string>,
    isMissing = false,
  ): Promise<Array<Market>> => {
    if (file.outcomes) return outcomes().find(ids)
    return isMissing ? marketsWithin(HOUR_MS) : markets()
  }

  const find = async (which: MarketLike): Promise<Market> =>
    'id' in which ? which : market(which)

  /**
   * Good enough to look at: a chart does not wait for the list. The list is on
   * its way all the same, for whatever is asked next.
   */
  const guess = (name: MarketName | OutcomeName): Market | null => {
    if ('outcome' in name || listed()) return null
    const guessed = file.guess?.(name.base, name.quote, name.settle)
    if (!guessed || !kinds.includes(guessed.kind)) return null
    void markets().catch(() => {})
    return guessed
  }

  const findToRead = async (which: MarketLike): Promise<Market> => {
    if ('id' in which) return which
    if (!listed()) await keeping
    return guess(which) ?? market(which)
  }

  // Requests

  const askFor = <T>(question: Ask<T> | Asks<T>): Promise<T> =>
    'asks' in question ? askAll(ask, question, unreadable) : ask(question)

  const candlePages = async (
    of: Market,
    timeframe: Timeframe,
    limit: number,
    range: { until?: number; after?: number; more?: number } = {},
    canWait?: boolean,
  ): Promise<Array<Candle>> => {
    const { candlesPerAsk, pagesAreTime } = file
    const later = <T>(one: Ask<T>): Ask<T> => ({ ...one, canWait })
    const pages = await pagesBack({
      ask: (page) => {
        const question = file.candles(of, timeframe, page)
        if (!question) return null
        return 'asks' in question
          ? askFor({ ...question, asks: question.asks.map(later) })
          : askFor(later(question))
      },
      perAsk:
        typeof candlesPerAsk === 'number'
          ? () => candlesPerAsk
          : (before) => candlesPerAsk(timeframe, before),
      limit,
      spanMs: TIMEFRAME_MS[timeframe],
      areTime: pagesAreTime,
      ...range,
    })
    return scaleCandles(pages, of)
  }

  /** What candles of this length are made of. */
  const sourceOf = (timeframe: Timeframe, of?: Market): Timeframe => {
    const own = of && file.foldsOf?.(of)?.[timeframe]
    const source = own ?? file.folds?.[timeframe] ?? timeframe
    if (file.timeframes[source]) return source
    throw trouble('unlisted', `${file.name} has no ${timeframe} candles`)
  }

  const candles: Exchange['candles'] = async (which, timeframe, range = {}) => {
    const { before, after, canWait } = range
    const span = TIMEFRAME_MS[timeframe]
    // One more than that, as time goes on until the exchange is asked.
    const all = ((before ?? Date.now()) - (after ?? 0)) / span
    const enough = Math.max(1, Math.floor(all) + 2)
    const { limit = after === undefined ? DEFAULT_CANDLES : enough } = range
    sourceOf(timeframe)
    const of = await findToRead(which)
    const source = sourceOf(timeframe, of)
    const read = (wanted: number, from?: number) => {
      const pages = { until: before, after: from, more: 2 }
      return candlePages(of, source, wanted, pages, canWait)
    }
    if (source === timeframe) return since(await read(limit, after), after)
    // One more, as the first one may begin before the parts we get.
    const wanted = (limit + 1) * (span / TIMEFRAME_MS[source])
    const parts = await read(wanted, after === undefined ? after : after - span)
    const whole = foldCandles(parts, timeframe, file.daysBegin)
    return since(whole, after).slice(-limit)
  }

  const cannot = (what: string) =>
    trouble('refused', `${file.name} does not say its ${what}`)

  const streams = live?.({
    file,
    where,
    kinds,
    bookLevels,
    ask,
    trouble,
    broken,
    unreadable,
    named: byIds,
    find,
    market,
    known,
    guess,
    sourceOf,
    candlePages,
    cannot,
    closed: () => closed,
  })
  const canQuote = !file.hearsTickers || !!streams

  return {
    id: file.id,
    name: file.name,
    kinds,
    get has() {
      const { isWebPage } = network
      const { account, needsApp } = file
      const can = (it: unknown) => !!it && !(isWebPage && needsApp)
      const hears = (what: PageHears): boolean =>
        !isWebPage ||
        !needsApp ||
        (needsApp !== true && needsApp.hears.includes(what))
      return {
        markets: can(file.markets),
        events: can(file.outcomes),
        candles: can(true),
        ticker: can(canQuote),
        tickers: can(canQuote && (file.tickers ?? file.hearsTickers)),
        book: can(true),
        trades: can(file.trades),
        fundingRates: can(file.fundingRates),
        pastFundingRates: can(file.pastFundingRates),
        openInterest: can(kinds.some((kind) => kind !== 'spot')),
        pastOpenInterest:
          can(file.pastOpenInterest) &&
          !(isWebPage && file.appOnly === 'pastOpenInterest'),
        watchCandles: can(streams),
        watchTicker: !!streams && hears('watchTicker'),
        watchTrades:
          !!streams &&
          !!(file.watchTrades ?? (file.asksEveryMs && file.trades)) &&
          hears('watchTrades'),
        watchBook: !!streams && hears('watchBook'),
        connect: can(
          streams && account && !(isWebPage && account.needsApp?.(where)),
        ),
      }
    },
    timeframes: (Object.keys(TIMEFRAME_MS) as Array<Timeframe>).filter(
      (each) => file.timeframes[file.folds?.[each] ?? each] !== undefined,
    ),
    // A caller may sort or filter the returned array in place. Keep the
    // order and contents of the list behind the indexes to ourselves.
    markets: async () => (await markets()).slice(),
    market,
    events: async (wanted, limit = DEFAULT_EVENTS) => {
      if (!file.outcomes) {
        throw trouble('refused', `${file.name} has nothing to bet on`)
      }
      const { markets: told, ...all } = file.outcomes.events(wanted, limit)
      const read = (answers: Array<unknown>) => {
        if (told) outcomes().learn(told(answers))
        return all.read(answers)
      }
      return askAll(ask, { ...all, read }, unreadable)
    },
    candles,
    ticker,
    tickers,
    book: async (which) => {
      const of = await findToRead(which)
      return fullBook(await ask(file.book(of)), of, bookLevels)
    },
    trades: async (which) => {
      const of = await findToRead(which)
      if (!file.trades) throw cannot('last trades')
      return readTrades(await ask(file.trades(of)), of)
    },
    fundingRates: async () => {
      if (!file.fundingRates) throw cannot('funding')
      return askAll(ask, file.fundingRates(), unreadable)
    },
    pastFundingRates: async (which, limit = 100) => {
      const of = await find(which)
      if (!file.pastFundingRates) throw cannot('past funding')
      const page = file.pastFundingRates
      return pagesBack({
        ask: (wanted) => {
          const question = page(of, wanted)
          return question && ask(question)
        },
        perAsk: () => file.pastFundingRatesPerAsk ?? limit,
        limit,
      })
    },
    openInterest: async (which) => {
      const of = await find(which)
      // Coins change hands and are gone. Only a contract is held open.
      if (of.kind === 'spot') throw cannot('open interest')
      if (!file.openInterest) {
        const { openInterest, ts } = await ticker(of)
        if (openInterest === null) throw cannot('open interest')
        return { openInterest, ts }
      }
      const { openInterest, ts } = await ask(file.openInterest(of))
      return { openInterest: times(openInterest, of.contractSize), ts }
    },
    pastOpenInterest: async (which, hours = 24) => {
      const of = await find(which)
      if (!file.pastOpenInterest) throw cannot('past open interest')
      const past = await ask(file.pastOpenInterest(of, hours))
      return past
        .map(({ openInterest, ts }) => ({
          openInterest: times(openInterest, of.contractSize),
          ts,
        }))
        .sort((a, b) => a.ts - b.ts)
    },
    ...streams?.methods,
    setRegion: (region) => {
      if (streams) streams.setRegion(region)
      else where.region = region
    },
    close: () => {
      if (closed) return
      closed = true
      streams?.close()
    },
  }

  async function ticker(which: MarketLike): Promise<Ticker> {
    if (file.hearsTickers) {
      if (!streams) throw cannot('price without a stream')
      const of = await findToRead(which)
      const heard = (await streams.hear([of])).get(of.id)
      if (heard) return heard
      throw trouble('unlisted', `${file.name} has no price for ${of.id}`)
    }
    const of = await findToRead(which)
    if (!file.ticker) {
      const inAll = (await tickers()).get(of.id)
      if (inAll) return inAll
      throw trouble('unlisted', `${file.name} has no price for ${of.id}`)
    }
    const ticker = fullTicker(file, await ask(file.ticker(of)), of)
    if (ticker) return ticker
    throw trouble('unlisted', `${file.name} has no price for ${of.id}`)
  }

  async function tickers(): Promise<Map<string, Ticker>> {
    if (file.hearsTickers) {
      if (!streams) throw cannot('prices without a stream')
      return streams.hear((await markets()).filter(({ open }) => open))
    }
    if (!file.tickers) throw cannot('prices at once')
    const [said, all] = await Promise.all([
      askAll(ask, file.tickers(kinds), unreadable),
      markets(),
    ])
    const byId = marketsById(all)
    const found = new Map<string, Ticker>()
    for (const { id, ticker } of said) {
      const full = fullTicker(file, ticker, byId.get(id) ?? null)
      if (full) found.set(id, full)
    }
    return found
  }
}

type LiveOptions = Omit<Host, 'poolIn' | 'forget' | 'network' | 'onError'> & {
  bookLevels: number
  market: Exchange['market']
  known: (which: MarketName | OutcomeName) => Market | null
  guess: (which: MarketName | OutcomeName) => Market | null
  sourceOf: (timeframe: Timeframe, of?: Market) => Timeframe
  candlePages: (
    of: Market,
    timeframe: Timeframe,
    limit: number,
  ) => Promise<Array<Candle>>
  cannot: (what: string) => ExchangeError
  closed: () => boolean
}

/** Keeping the live methods together lets a bundler leave them all out. */
function startLive(
  {
    file,
    where,
    kinds,
    bookLevels,
    ask,
    trouble,
    broken,
    unreadable,
    named: byIds,
    find,
    market,
    known,
    guess,
    sourceOf,
    candlePages,
    cannot,
    closed,
  }: LiveOptions,
  options: ExchangeOptions,
  network: Network,
) {
  const pools = new Map<string, TopicPool>()
  /** All of them, those of accounts too, and what tells where each one is. */
  const everyPool = new Map<TopicPool, () => string>()
  const accounts = new Set<Account>()
  const watches = new Map<string, Shared<any>>()
  // Watches still waiting for a market have no shared source to close yet.
  const pending = new Set<Stop>()

  /** Finds the connections a topic belongs on, among `among`. */
  const poolIn =
    (among: Map<string, TopicPool>, from: Where = where, own: OwnWay = {}) =>
    ({ socket }: Pick<Topic, 'socket'>): TopicPool => {
      const name = socket ?? Object.keys(file.sockets)[0]
      const there = among.get(name)
      if (there) return there
      const rule = file.sockets[name]
      const { ask: asks = ask, sign, signIn } = own
      const made = new TopicPool({
        exchange: file.id,
        rule,
        network,
        address: async (): Promise<SocketAddress> => {
          const address = rule.url(from)
          return typeof address === 'string'
            ? { url: address }
            : asks(address, address.signed ? sign : undefined)
        },
        keep: async ({ keep }) => {
          if (keep) await asks(keep, keep.signed ? sign : undefined)
        },
        ...(signIn && rule.signIn ? { signIn: () => signIn(rule) } : {}),
        onLatency: options.onLatency,
        onError: options.onError,
      })
      among.set(name, made)
      everyPool.set(made, () => JSON.stringify(rule.url(from)))
      return made
    }

  const deps = {
    file,
    ask,
    pool: poolIn(pools),
    broken,
    refused: (said: string, kind: ErrorKind = 'refused') =>
      trouble(
        kind,
        kind === 'needs-app'
          ? `${file.name} lets no web page hear this`
          : `${file.name} will not send this`,
        { said },
      ),
  }

  /** Connections for prices that somebody asks for once. */
  let listening: typeof deps | undefined
  let heard: Promise<unknown> | undefined
  /** One after the other: who is there already does not hear the first word. */
  const hear = (list: Array<Market>): Promise<Map<string, Ticker>> => {
    const mine = (heard ?? Promise.resolve()).then(() => {
      if (closed()) throw trouble('closed', `${file.name} was closed`)
      listening ??= { ...deps, pool: poolIn(new Map()) }
      return hearPrices(listening, list)
    })
    heard = mine.then(
      () => {},
      () => {},
    )
    return mine.catch((error: unknown) => {
      if (isExchangeError(error)) throw error
      throw trouble('network', `${file.name} could not be reached`, {
        cause: error,
      })
    })
  }

  const watch = <T>(
    which: MarketLike,
    name: string,
    source: (of: Market) => Source<T>,
    hear: Hear<T>,
    onState?: HearState,
  ): Stop => {
    const say = starting(orComplain(onState, options.onError))
    let stop: Stop | null = null
    let isOver = false
    const refuse = (error: unknown): void =>
      queueMicrotask(() => {
        if (!isOver) say({ is: 'refused', error: broken(error) })
      })
    const start = (of: Market): void => {
      if (closed()) return
      const key = `${name} ${of.kind} ${of.id}`
      let shared = watches.get(key) as Shared<T> | undefined
      if (!shared) {
        try {
          shared = new Shared<T>(source(of), () => watches.delete(key))
        } catch (error) {
          refuse(error)
          return
        }
        watches.set(key, shared)
      }
      stop = shared.add(hear, say)
    }
    const here = 'id' in which ? which : (known(which) ?? guess(which))
    if (closed()) {
      refuse(trouble('closed', `${file.name} was closed`))
    } else if (here) {
      start(here)
    } else {
      const name = which
      queueMicrotask(() => {
        if (!isOver && !closed()) say({ is: 'starting' })
      })
      const cancel = keepAsking(() => market(name), {
        got: (of) => {
          pending.delete(cancel)
          start(of)
        },
        failed: (error, retryInMs) => {
          const state = turnOf(broken(error), retryInMs)
          if (state.is === 'refused') pending.delete(cancel)
          say(state)
        },
      })
      pending.add(cancel)
      stop = () => {
        pending.delete(cancel)
        cancel()
      }
    }
    return () => {
      isOver = true
      stop?.()
      stop = null
    }
  }

  // Accounts

  const host: Host = {
    file,
    network,
    where,
    kinds,
    onError: options.onError,
    ask,
    trouble,
    broken,
    unreadable,
    named: byIds,
    find,
    poolIn,
    forget: (pool) => everyPool.delete(pool),
  }

  const connect: Exchange['connect'] = (asked) => {
    if (closed()) throw trouble('closed', `${file.name} was closed`)
    const { account: rules } = file
    if (!rules) {
      throw trouble('refused', `${file.name} takes no orders from here`)
    }
    const account = rules.open(host, rules, asked, () =>
      accounts.delete(account),
    )
    accounts.add(account)
    return account
  }

  const methods: Pick<Exchange, LiveMethod> = {
    watchCandles: (which, timeframe, hear, onState) =>
      watch(
        which,
        `candles ${timeframe}`,
        (of) => {
          const source = sourceOf(timeframe, of)
          // No page more than needed: a chart of a young coin is not worth
          // another request each time somebody looks at it.
          const past = (limit: number) => candlePages(of, source, limit)
          const bars = file.asksEveryMs
            ? askedCandles
            : file.watchCandles
              ? candleSource
              : tradedSource
          return source === timeframe
            ? bars(deps, of, timeframe, past)
            : foldedSource(
                { timeframe, source, daysBegin: file.daysBegin },
                (wanted) => bars(deps, of, source, past, wanted),
              )
        },
        hear,
        onState,
      ),
    watchTicker: (which, hear, onState) =>
      watch(
        which,
        'ticker',
        (of) =>
          file.asksEveryMs ? askedTicker(deps, of) : tickerSource(deps, of),
        hear,
        onState,
      ),
    watchTrades: (which, hear, onState) => {
      const { asksEveryMs, trades, watchTrades } = file
      const source = (of: Market) => {
        if (watchTrades) return tradeSource(deps, of, watchTrades(of))
        if (asksEveryMs && trades) return askedTrades(deps, of)
        throw cannot('trades')
      }
      return watch(which, 'trades', source, hear, onState)
    },
    watchBook: (which, hear, onState) =>
      watch(
        which,
        'book',
        (of) =>
          file.asksEveryMs
            ? askedBook(deps, of, bookLevels)
            : bookSource(deps, of, bookLevels),
        hear,
        onState,
      ),
    connect,
  }
  return {
    methods,
    hear,
    setRegion: (region: string | null) => {
      if (region === where.region) return
      const before = [...everyPool].map(
        ([each, address]) => [each, address, address()] as const,
      )
      where.region = region
      for (const [each, address, was] of before) {
        if (address() !== was) each.restart()
      }
    },
    close: () => {
      for (const cancel of pending) cancel()
      pending.clear()
      for (const each of [...accounts]) each.close()
      for (const each of watches.values()) each.end()
      watches.clear()
      for (const each of everyPool.keys()) each.close()
      everyPool.clear()
      pools.clear()
    },
  }
}
