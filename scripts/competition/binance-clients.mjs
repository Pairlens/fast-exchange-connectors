// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Compare numeric market data with the native and numeric results of two spot clients.
// Install @binance/spot@35.0.3 binance@3.9.0 axios@1.23.0 in a separate directory.
// From the repo root, use Node 24 to run this file with main/dist dist that-directory.
import { requireVersion } from './versions.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Socket } from 'node:net'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [main, candidate, directory, ...extra] = process.argv.slice(2)
if (!directory || extra.length || typeof process.threadCpuUsage !== 'function')
  throw Error(
    'Run with Node 24 and give two built dist paths and an SDK install directory.',
  )

// In this standalone process even a misconfigured mock must never contact an exchange.
Socket.prototype.connect = () => {
  throw Error('This benchmark is offline.')
}

let body, calls, expectedUrl
function reply(url, method) {
  if (method !== 'GET' || url !== expectedUrl)
    throw Error(`Unexpected ${method} ${url}`)
  calls++
  return body
}

async function fetch(url, init) {
  const text = reply(url, init.method)
  return {
    status: 200,
    statusText: 'OK',
    ok: true,
    headers: { forEach() {} },
    text: async () => text,
  }
}

requireVersion(directory, 'binance', '3.9.0')
requireVersion(directory, '@binance/spot', '35.0.3')
requireVersion(directory, 'axios', '1.23.0')
const load = createRequire(resolve(directory, 'package.json'))
const axios = load('axios')
axios.defaults.adapter = async (config) => ({
  config,
  data: reply(config.url, config.method.toUpperCase()),
  status: 200,
  statusText: 'OK',
  headers: {},
})
const { Spot } = load('@binance/spot')
const { MainClient } = load('binance')
const spot = new Spot({ configurationRestAPI: { retries: 0 } }).restAPI
const other = new MainClient({ disableTimeSync: true, customFetchFn: fetch })

async function pairlens(dir) {
  const from = (file) => import(pathToFileURL(resolve(dir, file)))
  const { createExchange } = await from('index.js')
  const { binance } = await from('exchanges/binance.js')
  return createExchange(
    { ...binance, budget: { weight: 1e6, perMs: 10 } },
    {
      network: { fetch, wake: null },
      bookLevels: 1000,
    },
  )
}

const clients = await Promise.all([pairlens(main), pairlens(candidate)])
const frame = (name) =>
  JSON.parse(readFileSync(`src/__tests__/frames/binance-${name}.json`))
const { ticker, candles } = frame('reads')
const {
  spot: { whole },
} = frame('book')
const btc = {
  id: 'BTCUSDT',
  base: 'BTC',
  quote: 'USDT',
  kind: 'spot',
  open: true,
  price: {},
  size: { step: '1' },
  contractSize: 1,
}
const avax = { ...btc, id: 'AVAXUSD1', base: 'AVAX', quote: 'USD1' }

// A full-depth response stresses parsing. Keep the volumes and all prices positive.
const levels = (side) =>
  Array.from({ length: 1000 }, (_, i) => [
    (48000 + (side * (i + 1)) / 100).toFixed(8),
    ((1 + (i % 137)) / 1000).toFixed(8),
  ])
const full = { lastUpdateId: 12345678, bids: levels(-1), asks: levels(1) }
const level = (row) => [Number(row[0]), Number(row[1])]
const book = (raw) => ({ bids: raw.bids.map(level), asks: raw.asks.map(level) })
// Repeat the three recorded rows with contiguous times to model one page.
const page = Array.from({ length: 300 }, (_, i) => {
  const row = [...candles[i % 3]]
  const earlier = (99 - Math.floor(i / 3)) * 3 * 3600000
  row[0] -= earlier
  row[6] -= earlier
  return row
})
const jobs = [
  {
    name: 'ticker',
    data: ticker,
    query: 'ticker/24hr?symbol=BTCUSDT',
    ours: (x) => x.ticker(btc),
    community: () => other.get24hrChangeStatistics({ symbol: btc.id }),
    official: () => spot.ticker24hr({ symbol: btc.id }),
    numeric: (r) => ({
      bid: Number(r.bidPrice),
      ask: Number(r.askPrice),
      last: Number(r.lastPrice),
      high24h: Number(r.highPrice),
      low24h: Number(r.lowPrice),
      change24h: Number(r.priceChangePercent),
      volume24h: Number(r.volume),
      quoteVolume24h: Number(r.quoteVolume),
      ts: r.closeTime,
    }),
  },
  ...[
    [avax, whole],
    [btc, full],
  ].map(([market, data]) => ({
    name: market === avax ? 'book57' : 'book2000',
    data,
    query: `depth?symbol=${market.id}&limit=1000`,
    ours: (x) => x.book(market),
    community: () => other.getOrderBook({ symbol: market.id, limit: 1000 }),
    official: () => spot.depth({ symbol: market.id, limit: 1000 }),
    numeric: book,
  })),
  {
    name: 'candles300',
    data: page,
    query: 'klines?symbol=BTCUSDT&interval=1h&limit=300',
    ours: (x) => x.candles(btc, '1h', { limit: 300 }),
    community: () =>
      other.getKlines({ symbol: btc.id, interval: '1h', limit: 300 }),
    official: () => spot.klines({ symbol: btc.id, interval: '1h', limit: 300 }),
    numeric: (raw) =>
      raw.map((row) => ({
        ts: row[0],
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      })),
  },
]

function clock() {
  const { user, system } = process.threadCpuUsage()
  return user + system
}
const quick = process.env.QUICK === '1'
const warmup = quick ? 1 : 3
const rounds = quick ? 2 : 12
const duration = quick ? 2000 : 60000
console.log('job,client,round,position,calls,cpu_us_per_call,wall_us_per_call')
for (const { name, data, query, ours, community, official, numeric } of jobs) {
  body = JSON.stringify(data)
  expectedUrl = 'https://api.binance.com/api/v3/' + query
  const expected = numeric(data)
  const officialData = async () => (await official()).data()
  const cases = [
    ['main', () => ours(clients[0])],
    ['candidate', () => ours(clients[1])],
    ['binance-native', community, true],
    ['binance-numeric', async () => numeric(await community())],
    ['spot-native', officialData, true],
    ['spot-numeric', async () => numeric(await officialData())],
  ]
  function verify(actual, native) {
    if (native) assert.deepEqual(actual, data)
    // Tickers and books can carry other fields. Check every shared field and row.
    const normalized = native ? numeric(actual) : actual
    for (const key of Object.keys(expected))
      assert.deepEqual(normalized[key], expected[key])
    if (Array.isArray(expected))
      assert.equal(normalized.length, expected.length)
  }
  for (const [, run, native] of cases) {
    calls = 0
    verify(await run(), native)
    assert.equal(calls, 1)
  }
  for (let round = -warmup; round < rounds; round++) {
    for (let i = 0; i < cases.length; i++) {
      const [client, run, native] =
        cases[(round + cases.length + i) % cases.length]
      calls = 0
      let count = 0,
        last,
        elapsed
      const start = performance.now()
      const before = clock()
      do {
        for (let j = 0; j < 8; j++) last = await run()
        count += 8
        elapsed = clock() - before
      } while (elapsed < duration)
      const wall = (performance.now() - start) * 1000
      assert.equal(calls, count)
      verify(last, native)
      if (round >= 0)
        console.log(
          [
            name,
            client,
            round + 1,
            i + 1,
            count,
            elapsed / count,
            wall / count,
          ].join(','),
        )
    }
  }
}
for (const client of clients) client.close()
