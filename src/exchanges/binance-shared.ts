// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * What Binance's spot exchange and its futures exchange have in common.
 *
 * They are two APIs with addresses, limits and accounts of their own that spell
 * most things the same way. So each has a file, and this is not an exchange.
 */

import { query } from '../core/query'
import { above0, candle, level } from '../core/rows'
import { plain } from '../core/decimal'
import { requestHex } from '../core/hmac'
import { fitId } from '../core/own-id'
import type {
  AccountFile,
  ApiKey,
  Ask,
  BookNews,
  ExchangeFile,
  News,
  Refusal,
  Signature,
  SocketRule,
  Where,
} from '../format'
import type { Broker, Key, OrderState, Side, Ticker, Trade } from '../types'

export type BinanceCandle = [
  opened: number,
  open: string,
  high: string,
  low: string,
  close: string,
  volume: string,
  ...rest: Array<unknown>,
]
export type BinanceTrade = {
  a: number
  p: string
  q: string
  T: number
  /** The one who bought had been waiting, so somebody sold to them. */
  m: boolean
}
/** Of the last 24 hours. Futures leave the best prices out. */
export type BinanceDay = {
  symbol: string
  lastPrice: string
  priceChangePercent: string
  bidPrice?: string
  askPrice?: string
  highPrice: string
  lowPrice: string
  volume: string
  quoteVolume: string
  closeTime: number
}
type BinanceDayNews = {
  E: number
  c: string
  P: string
  b?: string
  a?: string
  h: string
  l: string
  v: string
  q: string
}
export type BinanceBook = {
  lastUpdateId: number
  bids: Array<[price: string, size: string]>
  asks: Array<[price: string, size: string]>
  T?: number
}
type BinanceBookNews = {
  E: number
  U: number
  u: number
  pu?: number
  b: BinanceBook['bids']
  a: BinanceBook['asks']
}
type BinanceFilter = { filterType: string } & Record<string, string>

export const get = <T>(
  path: string,
  weight: number,
  read: (answer: any) => T,
): Ask<T> => ({ to: path, weight, read })

/** Its names go into addresses, and some of them are written in Chinese. */
export const named = (symbol: string): string =>
  `symbol=${encodeURIComponent(symbol)}`

export { above0, plain }

export { candle }

/**
 * What one order took from several others at one price is one trade here. Both
 * the list and the stream count that way, with the same numbers.
 */
export const trade = ({ a, p, q, T, m }: BinanceTrade): Trade => ({
  id: String(a),
  price: Number(p),
  size: Number(q),
  side: m ? 'sell' : 'buy',
  ts: T,
})

export const day = (raw: BinanceDay): Partial<Ticker> => ({
  last: Number(raw.lastPrice),
  bid: above0(raw.bidPrice),
  ask: above0(raw.askPrice),
  high24h: above0(raw.highPrice),
  low24h: above0(raw.lowPrice),
  change24h: Number(raw.priceChangePercent),
  volume24h: Number(raw.volume),
  quoteVolume24h: Number(raw.quoteVolume),
  ts: raw.closeTime,
})

const dayNews = (raw: BinanceDayNews): Partial<Ticker> => ({
  last: Number(raw.c),
  bid: above0(raw.b),
  ask: above0(raw.a),
  high24h: above0(raw.h),
  low24h: above0(raw.l),
  change24h: Number(raw.P),
  volume24h: Number(raw.v),
  quoteVolume24h: Number(raw.q),
  ts: raw.E,
})

/**
 * Its stream tells of changes at any price, however far away. A book that was
 * asked for ends after so many levels, so it says where that is.
 */
export const wholeBook =
  (upTo: number) =>
  (raw: BinanceBook): BookNews => ({
    whole: true,
    bids: raw.bids.map(level),
    asks: raw.asks.map(level),
    seq: raw.lastUpdateId,
    upTo,
    ts: raw.T,
  })

/** A change covers several numbers, and futures name the one before as well. */
const bookNews = (raw: BinanceBookNews): BookNews => ({
  bids: raw.b.map(level),
  asks: raw.a.map(level),
  from: raw.U,
  seq: raw.u,
  after: raw.pu,
  ts: raw.E,
})

/** One of the rules a market has for its orders. */
export const rule = (
  filters: Array<BinanceFilter>,
  name: string,
  other = name,
): Record<string, string | undefined> => {
  for (const filter of filters)
    if (filter.filterType === name || filter.filterType === other) return filter
  return {}
}

export const TIMEFRAMES: ExchangeFile['timeframes'] = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '2h': '2h',
  '4h': '4h',
  '6h': '6h',
  '8h': '8h',
  '12h': '12h',
  '1d': '1d',
  '3d': '3d',
  '1w': '1w',
  '1M': '1M',
}

// Its streams

/** `symbol@kind`, all in small letters. It never says that it has no such stream. */
export const stream = (symbol: string, kind: string, socket: string) => {
  const name = `${symbol.toLowerCase()}@${kind}`
  return { topics: [{ name, ask: name, socket }] }
}

/** Numbers of frames, to know the answers by. */
const ASKED = 1
const PING = 2

const spell = (method: string) => (params: Array<string>) => [
  JSON.stringify({ method, params, id: ASKED }),
]

/** Asks what kind of connection this is. That it answers is what counts. */
export const pingFrame = (id: number = PING): string =>
  JSON.stringify({ method: 'GET_PROPERTY', params: ['combined'], id })

type BinanceFrame = {
  id?: number
  stream?: string
  data?: { e: string } & Record<string, any>
  e?: string
}

function news({ stream: on, data }: BinanceFrame): Array<News> {
  if (!on || !data) return []
  switch (data.e) {
    case '24hrTicker':
      return [{ on, ticker: dayNews(data as unknown as BinanceDayNews) }]
    case 'aggTrade':
      return [{ on, trades: [trade(data as unknown as BinanceTrade)] }]
    case 'depthUpdate':
      return [{ on, book: bookNews(data as unknown as BinanceBookNews) }]
    case 'kline': {
      const { t, o, h, l, c, v } = data.k
      return [{ on, candles: [candle([t, o, h, l, c, v])] }]
    }
    default:
      return []
  }
}

/** A socket for prices. It wants few frames a second, with much in each. */
export const priceSocket = (url: (where: Where) => string): SocketRule => ({
  url,
  ping: { everyMs: 20_000, frame: () => pingFrame() },
  room: 200,
  perFrame: 100,
  // Spot hangs up after five in a second, and its own pings count.
  pace: { frames: 3, perMs: 1_000 },
  join: spell('SUBSCRIBE'),
  leave: spell('UNSUBSCRIBE'),
  read: (frame: BinanceFrame) => {
    if (frame.id === PING) return ['pong']
    // Ten minutes before it restarts, and after a day at the latest.
    if ((frame.data?.e ?? frame.e) === 'serverShutdown') {
      return [{ lost: 'Binance restarts this connection' }]
    }
    return news(frame)
  },
})

// Accounts

/** How long after we sent it a request may still arrive. */
const LATE_MS = 5_000

/** Everything goes into the address, orders too, and the signature last. */
export function signed(
  { to, headers, urgent }: Pick<Ask<unknown>, 'to' | 'headers' | 'urgent'>,
  key: Key,
  at: number,
): Signature | Promise<Signature> {
  // The field formatter escapes question marks in values.
  const start = to.indexOf('?') + 1
  const join = !start ? '?' : start === to.length ? '' : '&'
  const full = to + join + `recvWindow=${LATE_MS}&timestamp=${at}`
  const tag = requestHex(key, full.slice(start || to.length + 1), urgent)
  // Capture the matching API key before a browser signature can yield.
  const all = whoAsks(key, headers)
  if (typeof tag === 'string')
    return { to: full + '&signature=' + tag, headers: all }
  return tag.then((signature) => ({
    to: full + '&signature=' + signature,
    headers: all,
  }))
}

export const whoAsks = (
  key: Key,
  headers?: Signature['headers'],
): Record<string, string> =>
  headers
    ? { ...headers, 'X-MBX-APIKEY': key.apiKey }
    : { 'X-MBX-APIKEY': key.apiKey }

type Fields = Record<string, string | number | boolean | undefined>

export const own = <T>(
  path: string,
  about: Fields,
  weight: number,
  read: (answer: any) => T,
): Ask<T> => ({
  to: query(path, about),
  weight,
  read,
  signed: true,
})

/** Something that changes the account. */
export const act = <T>(
  method: 'POST' | 'DELETE',
  path: string,
  about: Fields | null,
  read: (answer: any) => T,
): Ask<T> => ({
  to: about ? query(path, about) : path,
  weight: 1,
  read,
  signed: true,
  method,
  urgent: true,
})

const NOT_THERE = [-2011, -2013]
const ABOUT_KEY = [-1002, -1022, -2008, -2014, -2015]
const TOO_OFTEN = [-1003, -1015]
/** "Status unknown": it may have done it all the same. */
const NOBODY_KNOWS = [-1001, -1006, -1007]
/** "Server is currently overloaded": it did not, and may a moment later. */
const OVERLOADED = -1008
const CLOCK = -1021
const BOTH_WAYS = -4061
const UNLISTED = -1121

export function refusal(status: number, answer: any): Refusal | null {
  const code: unknown = answer?.code
  // A yes may have a code as well: 200.
  if (typeof code !== 'number' || code >= 0) return null
  return reason(status, code, answer.msg || undefined)
}
function reason(
  status: number,
  code: number,
  said: string | undefined,
): Refusal {
  if (code === UNLISTED) return { kind: 'unlisted', said }
  if (NOT_THERE.includes(code)) return { kind: 'gone', said }
  if (TOO_OFTEN.includes(code) || status === 429 || status === 418) {
    return { kind: 'busy', said }
  }
  if (code === OVERLOADED) return { kind: 'busy', said, retryAfterMs: 1_000 }
  if (NOBODY_KNOWS.includes(code) || status >= 500)
    return { kind: 'network', said }
  if (ABOUT_KEY.includes(code))
    return { kind: 'key', said: `${said} (${code})` }
  if (code === CLOCK) {
    return { kind: 'refused', said: `${said} The clock of this device is off` }
  }
  if (code === BOTH_WAYS) {
    // Every order there names the side it is for, and closing is another order.
    return {
      kind: 'refused',
      said: 'This account is in hedge mode, and only one-way mode works here. It is a setting on Binance',
    }
  }
  return { kind: 'refused', said }
}

export const sideOf = (side: 'BUY' | 'SELL'): Side =>
  side === 'BUY' ? 'buy' : 'sell'

const STATES: Record<string, OrderState> = {
  FILLED: 'filled',
  CANCELED: 'cancelled',
  EXPIRED: 'cancelled',
  EXPIRED_IN_MATCH: 'cancelled',
  REJECTED: 'refused',
}
export const stateOf = (status: string): OrderState => STATES[status] ?? 'open'

/** Prices of nothing are zero, and so is a trigger that is not there. */
export const priceOrNull = (text: string | undefined): string | null =>
  above0(text) === null ? null : plain(text as string)

/** Binance accepts 36 characters. Pairs reserve the last two for suffixes. */
const MOST = 34
const FITS = /^[\w-]{1,34}$/

/** An order that came through a broker begins with its code. */
const markOf = ({ code }: Broker): string => `x-${code}`

export function ownId(id: string, broker: Broker | null): string {
  if (!broker) return fitId(id, FITS)
  const mark = markOf(broker)
  if (id.startsWith(mark) && FITS.test(id)) return id
  const room = MOST - mark.length
  return mark + fitId(id, FITS, room)
}

/**
 * Coins and futures have programs, and codes, of their own.
 * https://developers.binance.com/docs/binance_link
 */
export const broker: AccountFile<ApiKey, 'code'>['broker'] = {
  fields: ['code'],
  trouble: ({ code }) =>
    /^[\w-]{1,14}$/.test(code) && !code.startsWith('x-')
      ? null
      : 'A Binance broker code is up to 14 letters and digits, without the "x-" in front of it',
}
