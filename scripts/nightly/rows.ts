// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * What the nightly run looks at: every exchange, with the market it is looked at
 * with. A new exchange is a new row. `nightly.test.ts` fails until it has one.
 */

import { binance } from '../../src/exchanges/binance'
import { binanceFutures } from '../../src/exchanges/binance-futures'
import { bitfinex } from '../../src/exchanges/bitfinex'
import { bitget } from '../../src/exchanges/bitget'
import { bitvavo } from '../../src/exchanges/bitvavo'
import { coinbase } from '../../src/exchanges/coinbase'
import { cryptocom } from '../../src/exchanges/cryptocom'
import { gate } from '../../src/exchanges/gate'
import { htx } from '../../src/exchanges/htx'
import { hyperliquid } from '../../src/exchanges/hyperliquid'
import { kalshi } from '../../src/exchanges/kalshi'
import { kraken } from '../../src/exchanges/kraken'
import { krakenFutures } from '../../src/exchanges/kraken-futures'
import { kucoin } from '../../src/exchanges/kucoin'
import { kucoinFutures } from '../../src/exchanges/kucoin-futures'
import { mexc } from '../../src/exchanges/mexc'
import { okx } from '../../src/exchanges/okx'
import { polymarket } from '../../src/exchanges/polymarket'
import { upbit } from '../../src/exchanges/upbit'
import { createExchange, webNetwork } from '../../src/index'
import type {
  Abilities,
  Exchange,
  ExchangeOptions,
  MarketName,
} from '../../src/index'

export type Row = {
  /** What it is called in the report. */
  name: string
  /** The id of the exchange. */
  id: string
  /** Left out it is the outcome people trade most right now. */
  market?: MarketName
  open: () => Exchange
  /**
   * It counts what an address asks, and a machine of GitHub shares its address
   * with strangers. Being told to wait all the time says nothing about us then.
   */
  sharesItsTurns?: true
  /** What the place it is read at does not have, though the exchange does. */
  lacks?: Array<keyof Abilities>
}

type Openable = Parameters<typeof createExchange>[0]

const row = (
  file: unknown,
  market?: MarketName,
  { name, ...more }: ExchangeOptions & { name?: string } = {},
): Row => {
  const openable = file as Openable
  return {
    name: name ?? openable.id,
    id: openable.id,
    ...(market ? { market } : {}),
    open: () => createExchange(openable, more),
  }
}

/**
 * Where Binance answers everybody. GitHub's machines are in the US, which its
 * usual addresses turn away: its public copy of the prices of coins, and the test
 * network of the futures, which have no copy and speak the same way.
 */
const FOR_ALL = [
  ['https://api.binance.com', 'https://data-api.binance.vision'],
  ['wss://stream.binance.com', 'wss://data-stream.binance.vision'],
  ['https://fapi.binance.com', 'https://testnet.binancefuture.com'],
  ['wss://fstream.binance.com', 'wss://demo-fstream.binance.com'],
] as const

const forAll = (url: string): string => {
  const found = FOR_ALL.find(([usual]) => url.startsWith(usual))
  return found ? found[1] + url.slice(found[0].length) : url
}

const toBinance: ExchangeOptions = {
  network: {
    ...webNetwork,
    fetch: (url, init) => webNetwork.fetch(forAll(url), init),
    connect: (url, events) => webNetwork.connect(forAll(url), events),
  },
}

const coins = (quote: string): MarketName => ({ base: 'BTC', quote })
const future = (quote: string): MarketName => ({
  base: 'BTC',
  quote,
  settle: quote,
})

export const ROWS: Array<Row> = [
  row(binance, coins('USDT'), toBinance),
  // Another exchange, with books of its own.
  row(binance, coins('USDT'), { region: 'US', name: 'binance in the US' }),
  {
    ...row(binanceFutures, future('USDT'), toBinance),
    lacks: ['pastOpenInterest'],
  },
  row(bitfinex, coins('USD')),
  row(bitget, coins('USDT')),
  row(bitvavo, coins('EUR')),
  row(coinbase, coins('USD')),
  row(cryptocom, coins('USDT')),
  row(gate, coins('USDT')),
  row(htx, coins('USDT')),
  row(hyperliquid, future('USDC')),
  { ...row(kalshi), sharesItsTurns: true },
  // Its books in USDT are thin.
  row(kraken, coins('USD')),
  row(krakenFutures, future('USD')),
  row(kucoin, coins('USDT')),
  row(kucoinFutures, future('USDT')),
  row(mexc, coins('USDT')),
  row(okx, coins('USDT')),
  row(okx, future('USDT'), { name: 'okx, futures' }),
  row(polymarket),
  row(upbit, coins('USDT')),
  // Three exchanges, one for each country.
  row(upbit, coins('THB'), { region: 'TH', name: 'upbit in Thailand' }),
  row(upbit, coins('SGD'), { region: 'SG', name: 'upbit in Singapore' }),
]

/** Nobody is left out without a reason. */
export const NOT_LOOKED_AT: Record<string, string> = {
  bybit: 'it turns away American addresses, and GitHub has no others',
  'bybit-futures': 'the same',
}
