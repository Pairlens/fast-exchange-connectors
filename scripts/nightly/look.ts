// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Looks at one real exchange the way an app would use it: asks it everything it
 * can be asked without a key, watches one market for a while, then leaves it and
 * comes back. No order is sent, and there is no key to send one with.
 */

import { isExchangeError } from '../../src/index'
import type {
  Abilities,
  Book,
  Candle,
  Exchange,
  Market,
  PredictionEvent,
  StreamState,
  Ticker,
  Trade,
} from '../../src/index'
import type { Row } from './rows'

export type Found = {
  check: string
  /** `quiet` when the market gave nothing to look at, so nothing was proven. */
  is: 'right' | 'quiet' | 'wrong'
  why?: string
}

export type Looked = { name: string; found: Array<Found> }

export type Patience = {
  /** How long a stream gets to bring what is waited for. */
  watchMs: number
  /** How long it is watched at least, also when everything came at once. */
  leastMs: number
  /** How long a stream may be behind what the exchange says when it is asked. */
  behindMs: number
  /** How long everything may take to be back after somebody left. */
  backMs: number
  /** How long somebody is gone, each time. */
  awayMs: ReadonlyArray<number>
}

const PATIENCE: Patience = {
  watchMs: 45_000,
  leastMs: 20_000,
  behindMs: 20_000,
  backMs: 15_000,
  // Back in the same moment is what broke most often.
  awayMs: [0, 800, 0, 800],
}

const MINUTE = 60_000
/** How far our clock and the exchange's may be apart. */
const SKEW_MS = 2_000
/** How far two of an exchange's own answers about one volume may be apart. */
const ROUNDING = 0.001

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/** True as soon as something is so, false when it is not after all this time. */
async function until(is: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (!is()) {
    if (Date.now() >= end) return false
    await sleep(Math.min(100, ms))
  }
  return true
}

/** A machine of GitHub is one of many behind its address, so it waits its turn. */
async function inTurn<T>(ask: () => Promise<T>): Promise<T> {
  for (let left = 3; ; left--) {
    try {
      return await ask()
    } catch (error) {
      const isBusy = isExchangeError(error) && error.kind === 'busy'
      if (!isBusy || left === 0) throw error
      await sleep(Math.min(error.retryAfterMs ?? 5_000, 20_000))
    }
  }
}

const said = (error: unknown): string =>
  isExchangeError(error)
    ? [error.message, error.said && `it said: ${error.said}`]
        .filter(Boolean)
        .join(', ')
    : error instanceof Error
      ? error.message
      : String(error)

/** Something did not work. Somebody who had no turn has seen nothing at all. */
function failed(row: Row, check: string, error: unknown, what = ''): Found {
  if (row.sharesItsTurns && isExchangeError(error) && error.kind === 'busy') {
    return { check, is: 'quiet', why: 'it had no time for this address' }
  }
  return { check, is: 'wrong', why: what + said(error) }
}

// What is wrong with an answer. Null when nothing is.

const isAmount = (value: number) => Number.isFinite(value) && value > 0

export function wrongCandles(candles: ReadonlyArray<Candle>): string | null {
  for (const [i, { ts, open, high, low, close, volume }] of candles.entries()) {
    const at = `the candle of ${new Date(ts).toISOString()}`
    if (ts % MINUTE !== 0) return `${at} does not begin on the minute`
    if (ts > Date.now() + SKEW_MS) return `${at} has not begun yet`
    if (i > 0 && ts <= candles[i - 1].ts) return `${at} is out of order`
    if (![open, high, low, close].every(isAmount)) {
      return `${at} has a price that is none`
    }
    if (high < Math.max(open, close) || low > Math.min(open, close)) {
      return `${at} has a close or an open outside of its high and low`
    }
    if (!(volume >= 0)) return `${at} has no volume`
  }
  return null
}

export function wrongBook(
  { bids, asks }: Book,
  kind: Market['kind'],
): string | null {
  const isEmpty = kind === 'outcome' ? !bids.length && !asks.length : false
  if (isEmpty || (kind !== 'outcome' && (!bids.length || !asks.length))) {
    return `the book is empty (${bids.length} bids, ${asks.length} asks)`
  }
  for (const [side, levels, sign] of [
    ['bids', bids, -1],
    ['asks', asks, 1],
  ] as const) {
    for (const [i, [price, size]] of levels.entries()) {
      if (!isAmount(price) || !isAmount(size)) {
        return `the ${side} have ${size} at ${price}`
      }
      if (i > 0 && (price - levels[i - 1][0]) * sign <= 0) {
        return `the ${side} are out of order at ${price}`
      }
    }
  }
  const [bid, ask] = [bids[0]?.[0], asks[0]?.[0]]
  return bid !== undefined && ask !== undefined && bid >= ask
    ? `somebody pays ${bid} and somebody sells at ${ask}`
    : null
}

export function wrongTicker({ last, bid, ask }: Ticker): string | null {
  if (!isAmount(last)) return `the last price is ${last}`
  return bid !== null && ask !== null && bid > ask
    ? `the bid ${bid} is above the ask ${ask}`
    : null
}

export function wrongTrades(trades: ReadonlyArray<Trade>): string | null {
  for (const { id, price, size, side, ts } of trades) {
    if (!isAmount(price) || !isAmount(size)) return `${size} at ${price}`
    if (!id) return 'a trade has no id'
    if (side !== 'buy' && side !== 'sell') return `a trade is a ${side}`
    if (!(ts > 0) || ts > Date.now() + SKEW_MS) {
      return `a trade is from ${new Date(ts).toISOString()}`
    }
  }
  return null
}

export function wrongEvents(
  events: ReadonlyArray<PredictionEvent>,
): string | null {
  if (events.length === 0) return 'there is nothing to bet on'
  if (new Set(events.map(({ id }) => id)).size < events.length) {
    return 'an event is in there twice'
  }
  for (const { title, markets } of events) {
    if (!title) return 'an event has no title'
    if (!markets.some(({ state }) => state === 'open')) {
      return `${title} has no open question`
    }
    for (const { question, outcomes } of markets) {
      // The number of a question in place of its words.
      if (!question || /^0x[0-9a-f]+$/i.test(question)) {
        return `${title} has a question without words`
      }
      if (outcomes.length === 0) return `${question} has no answers`
      const odd = outcomes.find(
        ({ price }) => price !== null && !(price >= 0 && price <= 1),
      )
      if (odd) return `${question} costs ${odd.price}`
    }
  }
  return null
}

const oldestFirst = (list: ReadonlyArray<{ ts: number }>): string | null =>
  list.length === 0
    ? 'there is nothing'
    : list.some(({ ts }, i) => i > 0 && ts <= list[i - 1].ts)
      ? 'it is not in order'
      : null

// Asking

type There = { row: Row; exchange: Exchange; market: Market }
type Asked = Exclude<keyof Abilities, 'connect' | `watch${string}`>

/** One for each thing that can be asked, so a new one cannot be forgotten. */
const ASKS: Record<Asked, (there: There) => Promise<string | null>> = {
  markets: async ({ exchange, market }) => {
    const list = await exchange.markets()
    if (!list.some(({ id }) => id === market.id)) return `no ${market.id}`
    const names = list
      .filter(({ open }) => open)
      .map(({ base, quote, settle }) => `${base}/${quote}:${settle ?? ''}`)
    const twice = names.find((name, i) => names.indexOf(name) !== i)
    return twice ? `${twice} is in there twice` : null
  },
  events: async ({ exchange }) =>
    wrongEvents(await exchange.events({ busy: true }, 100)),
  candles: async ({ exchange, market }) => {
    const candles = await exchange.candles(market, '1m', { limit: 100 })
    // Some write down only the minutes in which somebody traded.
    const least = market.kind === 'outcome' ? 1 : 20
    return candles.length < least
      ? `${candles.length} candles where 100 were asked for`
      : wrongCandles(candles)
  },
  ticker: async ({ exchange, market }) =>
    wrongTicker(await exchange.ticker(market)),
  tickers: async ({ exchange, market }) => {
    const ticker = (await exchange.tickers()).get(market.id)
    return ticker ? wrongTicker(ticker) : `no ${market.id} among them`
  },
  book: async ({ exchange, market }) =>
    wrongBook(await exchange.book(market), market.kind),
  trades: async ({ exchange, market }) => {
    const trades = await exchange.trades(market)
    return trades.length === 0 ? 'nobody ever traded' : wrongTrades(trades)
  },
  fundingRates: async ({ exchange, market }) => {
    const rate = (await exchange.fundingRates()).find(
      ({ id }) => id === market.id,
    )
    if (!rate) return `no ${market.id} among them`
    return Math.abs(rate.rate) < 0.05 && rate.everyHours > 0
      ? null
      : `${rate.rate} every ${rate.everyHours} hours`
  },
  pastFundingRates: async ({ exchange, market }) =>
    oldestFirst(await exchange.pastFundingRates(market, 10)),
  openInterest: async ({ exchange, market }) => {
    const { openInterest } = await exchange.openInterest(market)
    return isAmount(openInterest) ? null : `it is ${openInterest}`
  },
  pastOpenInterest: async ({ exchange, market }) =>
    oldestFirst(await exchange.pastOpenInterest(market, 10)),
}

/** Coins are not held open, and only a perpetual pays for being held. */
const NOT_FOR: Record<Market['kind'], ReadonlyArray<Asked>> = {
  spot: [
    'fundingRates',
    'pastFundingRates',
    'openInterest',
    'pastOpenInterest',
  ],
  perp: [],
  outcome: ['fundingRates', 'pastFundingRates'],
}

// Watching

type Heard = {
  book?: Book
  ticker?: Ticker
  trades?: Array<Trade>
  /** The first candles there are, and then every change. */
  candles?: Map<number, Candle>
}
type Stream = keyof Heard

const WATCHES = {
  book: 'watchBook',
  ticker: 'watchTicker',
  trades: 'watchTrades',
  candles: 'watchCandles',
} as const satisfies Record<Stream, keyof Abilities>

/** Watches everything at once and keeps the last of it, and what was wrong. */
function listen({ exchange, market }: There) {
  const heard: Heard = {}
  const wrong: Partial<Record<Stream, string>> = {}
  const states: Partial<Record<Stream, StreamState>> = {}
  /** How often the candle that is open was told of, by when it began. */
  const open = new Map<number, number>()
  const note = (stream: Stream, why: string | null) => {
    if (why) wrong[stream] ??= why
  }
  const on = (stream: Stream) => (state: StreamState) => {
    states[stream] = state
  }
  const { has } = exchange
  const stops = [
    has.watchBook &&
      exchange.watchBook(
        market,
        (book) => {
          heard.book = book
          note('book', wrongBook(book, market.kind))
        },
        on('book'),
      ),
    has.watchTicker &&
      exchange.watchTicker(
        market,
        (ticker) => {
          heard.ticker = ticker
          note('ticker', wrongTicker(ticker))
        },
        on('ticker'),
      ),
    has.watchTrades &&
      exchange.watchTrades(
        market,
        (trades) => {
          heard.trades = [...(heard.trades ?? []), ...trades].slice(-500)
          note('trades', wrongTrades(trades))
        },
        on('trades'),
      ),
    has.watchCandles &&
      exchange.watchCandles(
        market,
        '1m',
        ({ candles, whole }) => {
          note('candles', wrongCandles(candles))
          if (!heard.candles && !whole) {
            note('candles', 'a change came before there was anything to change')
          }
          heard.candles ??= new Map()
          for (const candle of candles) heard.candles.set(candle.ts, candle)
          const last = candles.at(-1)
          if (last && Date.now() < last.ts + MINUTE - SKEW_MS) {
            open.set(last.ts, (open.get(last.ts) ?? 0) + 1)
          }
        },
        on('candles'),
      ),
  ]
  const streams = (Object.keys(WATCHES) as Array<Stream>).filter(
    (stream) => has[WATCHES[stream]],
  )
  return {
    heard,
    wrong,
    streams,
    /** The candle that is open was seen to move. */
    hasMoved: () => [...open.values()].some((times) => times > 1),
    /** Why there is nothing. */
    silence: (stream: Stream): Error => {
      const state = states[stream]
      return state && 'error' in state
        ? state.error
        : new Error('nothing came, and nobody said why')
    },
    stop: () => stops.forEach((stop) => stop && stop()),
  }
}

async function watch(there: There, patience: Patience): Promise<Array<Found>> {
  const { row, exchange, market } = there
  const from = Date.now()
  const { heard, wrong, streams, hasMoved, silence, stop } = listen(there)

  /**
   * Nothing happened, or nobody told us: from a stream the two look the same.
   * So the exchange is asked, and the stream gets a moment to say it too.
   */
  const missed = async (stream: 'trades' | 'candles') => {
    if (stream === 'trades') {
      if (!exchange.has.trades) return null
      const trades = await inTurn(() => exchange.trades(market))
      const newest = Math.max(0, ...trades.map(({ ts }) => ts))
      if (newest < from + SKEW_MS) return null
      return (await until(() => !!heard.trades, patience.behindMs))
        ? null
        : `somebody traded at ${new Date(newest).toISOString()}, and the stream never said it`
    }
    const candles = await inTurn(() =>
      exchange.candles(market, '1m', { limit: 5 }),
    )
    const traded = candles.filter(({ volume }) => volume > 0).at(-1)
    if (!traded) return null
    const hasIt = () => {
      const kept = heard.candles
      if (!kept) return false
      const same = kept.get(traded.ts)
      return (
        Math.max(...kept.keys()) > traded.ts ||
        (!!same && same.volume >= traded.volume * (1 - ROUNDING))
      )
    }
    return (await until(hasIt, patience.behindMs))
      ? null
      : `the exchange has a candle of ${new Date(traded.ts).toISOString()} that the stream never brought`
  }

  const judge = async (stream: Stream): Promise<Found> => {
    const check = `watch ${stream}`
    const why = wrong[stream]
    if (why) return { check, is: 'wrong', why }
    if (!heard[stream] && stream !== 'trades') {
      return failed(row, check, silence(stream))
    }
    const isSeen = stream === 'candles' ? hasMoved() : heard[stream]
    if (stream === 'book' || stream === 'ticker' || isSeen) {
      return { check, is: 'right' }
    }
    const behind = await missed(stream)
    return behind
      ? { check, is: 'wrong', why: behind }
      : { check, is: 'quiet', why: 'nobody traded meanwhile' }
  }

  try {
    await until(
      () => streams.every((stream) => heard[stream]) && hasMoved(),
      patience.watchMs,
    )
    await sleep(Math.max(0, from + patience.leastMs - Date.now()))
    return await Promise.all(
      streams.map((stream) =>
        judge(stream).catch((error: unknown) =>
          failed(
            row,
            `watch ${stream}`,
            error,
            'nothing moved, and asking why failed: ',
          ),
        ),
      ),
    )
  } finally {
    stop()
  }
}

/** Leaves a market and comes back, as somebody does who clicks around. */
async function comeBack(there: There, patience: Patience): Promise<Found> {
  const check = 'come back'
  for (const [round, away] of patience.awayMs.entries()) {
    const { heard, streams, silence, stop } = listen(there)
    // Nobody may have traded since.
    const wanted = streams.filter((stream) => stream !== 'trades')
    const isBack = await until(
      () => wanted.every((stream) => heard[stream]),
      patience.backMs,
    )
    stop()
    if (!isBack) {
      const gone = wanted.filter((stream) => !heard[stream])
      return failed(
        there.row,
        check,
        silence(gone[0]),
        `the ${round + 1}. time there was no ${gone.join(' and no ')}: `,
      )
    }
    if (away > 0) await sleep(away)
  }
  return { check, is: 'right' }
}

// All of it

/** The outcome people trade most, of those nobody can be sure about yet. */
async function busiest(exchange: Exchange): Promise<string> {
  const events = await inTurn(() => exchange.events({ busy: true }, 40))
  const [best] = events
    .flatMap(({ markets }) => markets)
    .filter(({ state, outcomes }) => {
      const price = outcomes[0]?.price ?? 0
      return state === 'open' && price > 0.1 && price < 0.9
    })
    .sort((a, b) => worth(b) - worth(a))
  if (!best) {
    throw new Error(
      `none of ${events.length} events has a question between 10 and 90 cents`,
    )
  }
  return best.outcomes[0].id
}

const worth = (market: PredictionEvent['markets'][number]): number =>
  market.volume24h ??
  market.quoteVolume24h ??
  market.volume ??
  market.quoteVolume ??
  0

export async function look(
  row: Row,
  given: Partial<Patience> = {},
): Promise<Looked> {
  const patience = { ...PATIENCE, ...given }
  const found: Array<Found> = []
  const opened: Array<Exchange> = []
  const open = () => {
    const exchange = row.open()
    opened.push(exchange)
    return exchange
  }

  try {
    let there: There
    try {
      const first = open()
      if (row.market) {
        const { market: name } = row
        const market = await inTurn(() => first.market(name))
        there = { row, exchange: first, market }
      } else {
        // Looked up by one that has seen nothing before, as after a reload.
        const outcome = await busiest(first)
        const exchange = open()
        const market = await inTurn(() => exchange.market({ outcome }))
        there = { row, exchange, market }
      }
    } catch (error) {
      return { name: row.name, found: [failed(row, 'find the market', error)] }
    }

    const { exchange, market } = there
    for (const asked of Object.keys(ASKS) as Array<Asked>) {
      if (!exchange.has[asked] || NOT_FOR[market.kind].includes(asked)) continue
      if (row.lacks?.includes(asked)) continue
      try {
        const why = await inTurn(() => ASKS[asked](there))
        found.push(
          why
            ? { check: asked, is: 'wrong', why }
            : { check: asked, is: 'right' },
        )
      } catch (error) {
        found.push(failed(row, asked, error))
      }
    }
    found.push(...(await watch(there, patience)))
    found.push(await comeBack(there, patience))
  } catch (error) {
    found.push(failed(row, 'look at it', error))
  } finally {
    for (const exchange of opened) exchange.close()
  }
  return { name: row.name, found }
}
