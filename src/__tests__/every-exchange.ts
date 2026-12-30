// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Every exchange there is, each with a key that opens nothing and a market it
 * could have. For the promises that have to hold at all of them, so that a new
 * one is held to them from its first day.
 */

import { generateKeyPairSync } from 'node:crypto'
import { binance } from '../exchanges/binance'
import { binanceFutures } from '../exchanges/binance-futures'
import { bitfinex } from '../exchanges/bitfinex'
import { bitget } from '../exchanges/bitget'
import { bitvavo } from '../exchanges/bitvavo'
import { bybit } from '../exchanges/bybit'
import { bybitFutures } from '../exchanges/bybit-futures'
import { coinbase } from '../exchanges/coinbase'
import { cryptocom } from '../exchanges/cryptocom'
import { gate } from '../exchanges/gate'
import { htx } from '../exchanges/htx'
import { hyperliquid } from '../exchanges/hyperliquid'
import { kalshi } from '../exchanges/kalshi'
import { kraken } from '../exchanges/kraken'
import { krakenFutures } from '../exchanges/kraken-futures'
import { kucoin } from '../exchanges/kucoin'
import { kucoinFutures } from '../exchanges/kucoin-futures'
import { mexc } from '../exchanges/mexc'
import { okx } from '../exchanges/okx'
import { polymarket } from '../exchanges/polymarket'
import { upbit } from '../exchanges/upbit'
import type { AccountFile, ExchangeFile, Where } from '../format'
import type { Broker, Key, Market } from '../types'

export type Kit = {
  file: ExchangeFile
  account: AccountFile
  key: Key
  market: Market
  /** A mark it would take. Left out where it documents none. */
  broker?: Broker
}

const words = { apiKey: 'my-key', secret: 'my-secret' }
const threeWords = { ...words, passphrase: 'my-words' }
/** Base64, as Kraken's secrets are. */
const packed = { apiKey: 'my-key', secret: btoa('a secret of no account') }
const ed25519 = () =>
  generateKeyPairSync('ed25519').privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  }) as string

const spot: Market = {
  id: 'BTCUSD',
  kind: 'spot',
  base: 'BTC',
  quote: 'USD',
  open: true,
  price: { step: '0.01' },
  size: { step: '0.00001' },
  contractSize: 1,
}
const perp: Market = { ...spot, kind: 'perp', settle: 'USD' }
const outcome: Market = {
  ...spot,
  kind: 'outcome',
  price: { step: '0.01', below: '1' },
  outcome: {
    label: 'Yes',
    question: 'Will it?',
    event: 'IT',
    endsAt: 0,
    paid: null,
  } as Market['outcome'],
}

const kit = (file: unknown, key: Key, market: Market, broker?: Broker): Kit => {
  const exchange = file as ExchangeFile
  if (!exchange.account) throw new Error(`${exchange.name} has no accounts`)
  return {
    file: exchange,
    account: exchange.account,
    key,
    market,
    ...(broker ? { broker } : {}),
  }
}

const code = { code: 'CODE12' }
const partner = { partner: 'PARTNER', name: 'NAME', key: 'partner-secret' }
const WALLET = '0x1111111111111111111111111111111111111111'
const privateKey = `0x${'42'.repeat(32)}`

export const EVERY: Array<Kit> = [
  kit(binance, words, spot, code),
  kit(binanceFutures, words, perp, code),
  kit(bitfinex, words, spot, code),
  kit(bitget, threeWords, spot, code),
  kit(bitvavo, words, spot),
  kit(bybit, words, spot, code),
  kit(bybitFutures, words, perp, code),
  kit(
    coinbase,
    { apiKey: 'organizations/o/apiKeys/k', secret: ed25519() },
    {
      ...spot,
      own: { book: 'BTC-USD' },
    },
  ),
  kit(cryptocom, words, spot, code),
  kit(gate, words, spot, code),
  kit(
    htx,
    { ...words, accountId: '100009' },
    {
      ...spot,
      own: { name: 'BTC-USDT' },
    },
  ),
  kit(
    hyperliquid,
    { address: WALLET, privateKey },
    { ...perp, own: { asset: 3, onlyIsolated: false } },
    { address: `0x${'aB'.repeat(20)}`, feeBps: '2.5' },
  ),
  kit(
    kalshi,
    { apiKey: 'my-key', secret: ed25519() },
    {
      ...outcome,
      own: { ticker: 'IT-1', side: 'yes' },
    },
  ),
  kit(kraken, packed, {
    ...spot,
    own: { altname: 'XBTUSD', pricePlaces: 1, sizePlaces: 8 },
  }),
  kit(krakenFutures, packed, {
    ...perp,
    own: { pricePlaces: 0, sizePlaces: 4 },
  }),
  kit(kucoin, threeWords, spot, partner),
  kit(kucoinFutures, threeWords, perp, partner),
  kit(mexc, words, { ...spot, own: { band: 0.2 } }, code),
  kit(okx, threeWords, spot, code),
  kit(
    polymarket,
    {
      ...threeWords,
      secret: btoa('a secret of no account'),
      privateKey,
      wallet: WALLET,
      signer: WALLET,
      kind: '3',
    },
    {
      ...outcome,
      id: '123',
      own: { index: 0, isNewer: true, oneWinner: false, question: '0x1' },
    },
    { code: `0x${'cD'.repeat(32)}` },
  ),
  kit(upbit, words, spot),
]

export const LIVE: Where = { region: null, paper: false, broker: null }
