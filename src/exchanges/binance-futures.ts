// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Binance Futures: perpetuals settled in dollars of one kind or another.
 * Written from
 * https://developers.binance.com/docs/derivatives/usds-margined-futures
 *
 * What is not obvious about it:
 * - It is not the spot exchange with more markets: its addresses, its limits,
 *   its accounts and the numbers of its orders are its own.
 * - Its sockets are three, by what they tell: prices, books, and an account.
 *   A stream asked for at the wrong one is taken and stays silent.
 * - A size is always in coins. 1000PEPE is a coin of its own here, worth a
 *   thousand PEPE.
 * - Shares and metals are perpetuals too, under another name. Trading them
 *   takes a contract that somebody has to sign on Binance first.
 * - What is held of a contract is only told one market at a time.
 */

import { orderNumbers } from '../core/names'
import { withLeverage } from '../core/connect'
import {
  binanceFuturesAccount,
  futuresAccountSocket,
} from './binance-futures-account'
import {
  TIMEFRAMES,
  candle,
  day,
  get,
  named,
  plain,
  priceSocket,
  refusal,
  rule,
  stream,
  trade,
  wholeBook,
} from './binance-shared'
import type { BinanceDay } from './binance-shared'
import type { ApiKey, ExchangeFile, PriceFile, Where } from '../format'
import type { Market } from '../types'

type BinanceContract = {
  symbol: string
  contractType: string
  status: string
  baseAsset: string
  quoteAsset: string
  marginAsset: string
  filters: Array<{ filterType: string } & Record<string, string>>
}
type BinanceMark = {
  symbol: string
  markPrice: string
  indexPrice: string
  lastFundingRate: string
  nextFundingTime: number
  time: number
}
type BinanceFundingRule = { symbol: string; fundingIntervalHours: number }

/** Without an end. The others are settled on a Friday. */
const ENDLESS = new Set(['PERPETUAL', 'TRADIFI_PERPETUAL'])

function market(raw: BinanceContract): Array<Market> {
  if (!ENDLESS.has(raw.contractType)) return []
  const { filters } = raw
  const {
    stepSize = '1',
    minQty = '0',
    maxQty = '0',
  } = rule(filters, 'LOT_SIZE')
  const { notional } = rule(filters, 'MIN_NOTIONAL')
  return [
    {
      id: raw.symbol,
      kind: 'perp',
      base: raw.baseAsset,
      quote: raw.quoteAsset,
      settle: raw.marginAsset,
      open: raw.status === 'TRADING',
      price: {
        step: plain(rule(filters, 'PRICE_FILTER').tickSize ?? '1'),
      },
      size: {
        step: plain(stepSize),
        min: plain(minQty),
        max: plain(maxQty),
        ...(notional ? { minWorth: plain(notional) } : {}),
      },
      contractSize: 1,
    },
  ]
}

const LEVELS = 1000
const bookOf = (symbol: string, levels: number, weight: number) =>
  get(
    `/fapi/v1/depth?${named(symbol)}&limit=${levels}`,
    weight,
    wholeBook(levels),
  )
const priceOf = ({ id }: Market) =>
  get(`/fapi/v1/ticker/24hr?${named(id)}`, 1, day)
const lastTrades = ({ id }: Market) =>
  get(`/fapi/v1/aggTrades?${named(id)}&limit=100`, 20, (all) => all.map(trade))

const candleWeight = (limit: number): number =>
  limit < 100 ? 1 : limit < 500 ? 2 : limit <= 1_000 ? 5 : 10

const marks = get('/fapi/v1/premiumIndex', 10, (all) => all)

/** 500 of these in five minutes, next to what everything else may take. */
const FUNDING_WEIGHT = 24
/** Where nothing else is said. */
const USUAL_HOURS = 8

// Both APIs put the practice network on a separate host.
const prefix = ({ paper }: Where) => (paper ? 'demo-' : '')

/** Its prices alone, for an app that places no orders. */
export const binanceFuturesPrices: PriceFile = {
  id: 'binance-futures',
  name: 'Binance Futures',
  kinds: ['perp'],
  rest: (where) => `https://${prefix(where)}fapi.binance.com`,
  budget: { weight: 2_400, perMs: 60_000 },

  sockets: {
    market: socketOf('market'),
    public: socketOf('public'),
  },

  refusal,

  markets: () => [
    get('/fapi/v1/exchangeInfo', 1, ({ symbols }) => symbols.flatMap(market)),
  ],

  timeframes: TIMEFRAMES,
  candlesPerAsk: 1_500,
  writesQuiet: true,
  candles: ({ id }, every, { limit, before }) =>
    get(
      `/fapi/v1/klines?${named(id)}&interval=${TIMEFRAMES[every]}&limit=${limit}${before === null ? '' : `&endTime=${before - 1}`}`,
      candleWeight(limit),
      (all) => all.map(candle),
    ),
  watchCandles: ({ id }, every) =>
    stream(id, `kline_${TIMEFRAMES[every]}`, 'market'),

  ticker: priceOf,
  tickers: () => ({
    asks: [get('/fapi/v1/ticker/24hr', 40, (all) => all), marks],
    read: ([days, now]: [Array<BinanceDay>, Array<BinanceMark>]) => {
      const byId = new Map<string, BinanceMark>()
      for (const mark of now) byId.set(mark.symbol, mark)
      return days.map((raw) => {
        const mark = byId.get(raw.symbol)
        return {
          id: raw.symbol,
          ticker: {
            ...day(raw),
            ...(mark
              ? {
                  mark: +mark.markPrice,
                  index: +mark.indexPrice,
                  funding: +mark.lastFundingRate,
                }
              : {}),
          },
        }
      })
    },
  }),
  watchTicker: (market) => ({
    ...stream(market.id, 'ticker', 'market'),
    first: priceOf(market),
  }),

  trades: lastTrades,
  watchTrades: (market) => ({
    ...stream(market.id, 'aggTrade', 'market'),
    first: lastTrades(market),
  }),

  book: ({ id }) => bookOf(id, LEVELS, 20),
  watchBook: ({ id }) => ({
    ...stream(id, 'depth@100ms', 'public'),
    first: bookOf(id, 100, 5),
    whole: bookOf(id, LEVELS, 20),
  }),

  fundingRates: () => ({
    asks: [marks, get('/fapi/v1/fundingInfo', FUNDING_WEIGHT, (all) => all)],
    read: ([now, rules]: [Array<BinanceMark>, Array<BinanceFundingRule>]) => {
      const hours = new Map<string, number>()
      for (const rule of rules)
        hours.set(rule.symbol, rule.fundingIntervalHours)
      return now
        .filter(({ nextFundingTime }) => nextFundingTime > 0)
        .map((raw) => ({
          id: raw.symbol,
          rate: +raw.lastFundingRate,
          everyHours: hours.get(raw.symbol) ?? USUAL_HOURS,
          nextAt: raw.nextFundingTime,
          mark: +raw.markPrice,
          index: +raw.indexPrice,
          ts: raw.time,
        }))
    },
  }),
  pastFundingRatesPerAsk: 200,
  pastFundingRates: ({ id }, { limit, before }) =>
    get(
      `/fapi/v1/fundingRate?${named(id)}&limit=${limit}${before === null ? '' : `&endTime=${before - 1}`}`,
      FUNDING_WEIGHT,
      (all: Array<{ fundingRate: string; fundingTime: number }>) =>
        all.map(({ fundingRate, fundingTime }) => ({
          rate: +fundingRate,
          ts: fundingTime,
        })),
    ),
  openInterest: ({ id }) =>
    get(
      `/fapi/v1/openInterest?${named(id)}`,
      1,
      (raw: { openInterest: string; time: number }) => ({
        openInterest: +raw.openInterest,
        ts: raw.time,
      }),
    ),
  pastOpenInterest: ({ id }, hours) =>
    get(
      `/futures/data/openInterestHist?${named(id)}&period=1h&limit=${hours}`,
      1,
      (all: Array<{ sumOpenInterest: string; timestamp: number }>) =>
        all.map(({ sumOpenInterest, timestamp }) => ({
          openInterest: +sumOpenInterest,
          ts: timestamp,
        })),
    ),
}

function socketOf(channel: 'market' | 'public') {
  return priceSocket(
    (where) => `wss://${prefix(where)}fstream.binance.com/${channel}/stream`,
  )
}

export const binanceFutures: ExchangeFile<ApiKey, 'code'> =
  /* @__PURE__ */ withLeverage(
    binanceFuturesPrices,
    () => ({
      account: binanceFuturesAccount,
      sockets: { private: futuresAccountSocket },
    }),
    { numbers: orderNumbers },
  )
