// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Run from the repository root. Install CCXT and YGCC separately and supply the
// directories containing their node_modules. All replies stay in memory.
import { cpuPanel } from './order-panel.mjs'
import { selectTransport, ygcc } from './ygcc.mjs'
import { requireVersion } from './versions.mjs'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [base, branch, dependencies, ygccDir, mode] = process.argv.slice(2)
if (!ygccDir || (mode !== undefined && mode !== '--quick'))
  throw Error('Usage: node rest.mjs main/dist dist ccxt-dir ygcc-dir [--quick]')
// Fail closed even if an SDK changes how it selects its transport.
Socket.prototype.connect = () => {
  throw Error('This benchmark is offline.')
}
globalThis.fetch = async () => {
  throw Error('Unexpected request outside the in-memory transport.')
}

const file = (...parts) => pathToFileURL(resolve(...parts))
const { default: ccxt } = await import(
  file(dependencies, 'node_modules/ccxt/js/ccxt.js')
)
const pkg = JSON.parse(
  readFileSync(file(dependencies, 'node_modules/ccxt/package.json')),
)
requireVersion(dependencies, 'ccxt', '4.6.0')
console.error(
  'CCXT package',
  pkg.version,
  'module',
  ccxt.version,
  'Node',
  process.version,
)
const key = {
  apiKey: 'offline',
  secret: 'offline-example',
  passphrase: 'example',
}
const clientOrderId = 'offline123'
const id = '987654321'
const symbol = 'BTC/USDT'
const name = { base: 'BTC', quote: 'USDT' }
const tasks = [
  'ticker',
  'book',
  'candles',
  'trades',
  'market',
  'limit',
  'cancel',
]
const at = 1798570800000
const rows = (n, make) => Array.from({ length: n }, (_, i) => make(i))

// The tickers and spot market records come from the exchange fixtures.
// Other replies are synthetic. Each implementation parses the same text.
function responses(okx, raw, depth) {
  const levels = (sign) =>
    rows(depth, (i) => [
      String(48000 + sign * (i + 1)),
      (0.01 + i / 100000).toFixed(5),
      ...(okx ? ['0', '1'] : []),
    ])
  const book = { bids: levels(-1), asks: levels(1) }
  const candles = rows(100, (i) => {
    const ts = at - (99 - i) * 3600000
    const values = ['48000', '48100', '47900', String(48000 + i), '1']
    return okx
      ? [String(ts), ...values, '48000', '48000', '1']
      : [ts, ...values, ts + 3599999, '48000', 4, '0.5', '24000', '0']
  })
  const trades = rows(100, (i) => {
    const ts = at + i
    const price = String(48000 + i)
    const size = '0.012'
    return okx
      ? {
          instId: 'BTC-USDT',
          tradeId: String(8000 + i),
          px: price,
          sz: size,
          ts: String(ts),
          side: i % 2 ? 'sell' : 'buy',
        }
      : {
          a: 8000 + i,
          p: price,
          q: size,
          f: 9000 + i,
          l: 9000 + i,
          T: ts,
          m: !!(i % 2),
          M: true,
        }
  })
  const result = (action) => {
    const buy = action === 'market'
    const status = buy ? 'FILLED' : action === 'cancel' ? 'CANCELED' : 'NEW'
    return {
      symbol: 'BTCUSDT',
      orderId: Number(id),
      orderListId: -1,
      clientOrderId,
      transactTime: at,
      price: buy ? '0' : '49000',
      origQty: '0.012',
      executedQty: buy ? '0.012' : '0',
      cummulativeQuoteQty: buy ? '576' : '0',
      status,
      timeInForce: 'GTC',
      type: buy ? 'MARKET' : 'LIMIT',
      side: buy ? 'BUY' : 'SELL',
    }
  }
  const reply = (data) => ({ code: '0', msg: '', data })
  const success = reply([
    { ordId: id, clOrdId: clientOrderId, sCode: '0', sMsg: '' },
  ])
  return okx
    ? {
        ticker: reply([raw.spotTickers.data[0]]),
        book: reply([{ ...book, ts: String(at), seqId: 123 }]),
        candles: reply(candles.reverse()),
        trades: reply(trades.reverse()),
        market: success,
        limit: success,
        cancel: success,
      }
    : {
        ticker: raw.ticker,
        book: { ...book, lastUpdateId: 123 },
        candles,
        trades,
        market: result('market'),
        limit: result('limit'),
        cancel: result('cancel'),
      }
}

function transport() {
  let response
  const wire = {
    calls: 0,
    set(data) {
      const body = JSON.stringify(data)
      response = {
        status: 200,
        statusText: 'OK',
        ok: true,
        headers: { get: () => null },
        text: async () => body,
      }
    },
    async fetch(url, init) {
      wire.calls++
      wire.url = url
      wire.init = init
      return response
    },
    connect() {
      throw Error('Unexpected socket')
    },
  }
  return wire
}

async function pairlens(dist, venue, raw, depth) {
  const { createExchange } = await import(file(dist, 'index.js'))
  const adapter = (await import(file(dist, 'exchanges', venue + '.js')))[venue]
  const market = adapter.markets(['spot'])[0].read(raw.spot ?? raw.markets)[0]
  const wire = transport()
  // Keep admission active with enough budget to avoid sleeping.
  const api = createExchange(
    { ...adapter, budget: { weight: 1e9, perMs: 1000 } },
    {
      network: wire,
      bookLevels: depth,
      kinds: ['spot'],
      markets: { from: adapter.rest({}), at: Date.now(), list: [market] },
    },
  )
  const account = api.connect({ key: { ...key } })
  const order = {
    clientOrderId,
    market: name,
    mode: 'live',
    type: 'market',
    side: 'buy',
    size: { coins: '0.012' },
  }
  const limit = { ...order, type: 'limit', side: 'sell', price: '49000' }
  const range = { limit: 100 }
  const by = { id }
  return {
    wire,
    ticker: () => api.ticker(name),
    book: () => api.book(name),
    trades: () => api.trades(name),
    candles: () => api.candles(name, '1h', range),
    market: () => account.placeOrder(order),
    limit: () => account.placeOrder(limit),
    cancel: () => account.cancelOrder(name, by),
    close: () => api.close(),
  }
}

function other(venue, raw, depth) {
  const wire = transport()
  const okx = venue === 'okx'
  // Match single order endpoints, aggregate trades and receive windows.
  const api = new ccxt[venue]({
    apiKey: key.apiKey,
    secret: key.secret,
    password: key.passphrase,
    fetchImplementation: wire.fetch,
    enableRateLimit: false,
    options: okx
      ? { createOrder: 'privatePostTradeOrder' }
      : {
          recvWindow: 5000,
          crossMarginPairsData: [],
          isolatedMarginPairsData: [],
          fetchTradesMethod: 'publicGetAggTrades',
        },
  })
  assert.equal(api.fetchImplementation, wire.fetch)
  api.setMarkets([
    api.parseMarket(okx ? raw.spot.data[0] : raw.markets.symbols[0]),
  ])
  assert.equal(api.market(symbol).id, okx ? 'BTC-USDT' : 'BTCUSDT')
  const params = okx
    ? { clientOrderId }
    : { clientOrderId, newOrderRespType: 'RESULT' }
  return {
    wire,
    ticker: () => api.fetchTicker(symbol),
    book: () => api.fetchOrderBook(symbol, depth),
    candles: () => api.fetchOHLCV(symbol, '1h', undefined, 100),
    trades: () => api.fetchTrades(symbol, undefined, 100),
    market: () =>
      api.createOrder(symbol, 'market', 'buy', 0.012, undefined, params),
    limit: () => api.createOrder(symbol, 'limit', 'sell', 0.012, 49000, params),
    cancel: () => api.cancelOrder(id, symbol),
    close: () => api.close(),
  }
}

// Check the economic fields, method, path and signature on both sides.
// Binance accepts the signed payload in either the URL or the body.
function checkWire(wire, okx, task) {
  const { pathname, searchParams, search } = new URL(wire.url)
  const { body, headers, method = 'GET' } = wire.init
  const buy = task === 'market'
  const cancel = task === 'cancel'
  const reads = okx
    ? {
        ticker: 'market/ticker',
        book: 'market/books',
        candles: 'market/candles',
        trades: 'market/trades',
      }
    : {
        ticker: 'ticker/24hr',
        book: 'depth',
        candles: 'klines',
        trades: 'aggTrades',
      }
  if (reads[task]) {
    assert.equal(method, 'GET')
    assert.equal(pathname, (okx ? '/api/v5/' : '/api/v3/') + reads[task])
    const wanted = okx ? { instId: 'BTC-USDT' } : { symbol: 'BTCUSDT' }
    if (task === 'book')
      Object.assign(wanted, okx ? { sz: '400' } : { limit: '1000' })
    if (task === 'candles')
      Object.assign(wanted, okx ? { bar: '1H' } : { interval: '1h' })
    if (task === 'candles' || task === 'trades') wanted.limit = '100'
    assert.deepEqual(Object.fromEntries(searchParams), wanted)
    return
  }
  const mac = createHmac('sha256', key.secret)
  const h = new Headers(headers)
  assert.equal(method, !okx && cancel ? 'DELETE' : 'POST')
  if (okx) {
    assert.equal(
      pathname,
      cancel ? '/api/v5/trade/cancel-order' : '/api/v5/trade/order',
    )
    assert.equal(h.get('ok-access-key'), key.apiKey)
    assert.equal(h.get('ok-access-passphrase'), key.passphrase)
    const ts = h.get('ok-access-timestamp')
    assert.ok(Number.isFinite(Date.parse(ts)))
    assert.equal(
      h.get('ok-access-sign'),
      mac.update(ts + method + pathname + search + body).digest('base64'),
    )
    const fields = JSON.parse(body)
    assert.equal(fields.instId, 'BTC-USDT')
    if (cancel) return assert.equal(fields.ordId, id)
    assert.equal(fields.tdMode, 'cash')
    assert.equal(fields.side, buy ? 'buy' : 'sell')
    assert.equal(fields.ordType, task)
    assert.equal(fields.clOrdId, clientOrderId)
    assert.equal(fields.sz, '0.012')
    if (buy) assert.equal(fields.tgtCcy, 'base_ccy')
    else assert.equal(fields.px, '49000')
  } else {
    assert.equal(pathname, '/api/v3/order')
    assert.equal(h.get('x-mbx-apikey'), key.apiKey)
    const [message, signature] = (body || search.slice(1)).split('&signature=')
    assert.equal(signature, mac.update(message).digest('hex'))
    const fields = Object.fromEntries(new URLSearchParams(message))
    assert.equal(fields.symbol, 'BTCUSDT')
    assert.equal(fields.recvWindow, '5000')
    assert.ok(Number(fields.timestamp) > 0)
    if (cancel) return assert.equal(fields.orderId, id)
    assert.equal(fields.newClientOrderId, clientOrderId)
    assert.equal(fields.newOrderRespType, 'RESULT')
    assert.equal(fields.type, task.toUpperCase())
    assert.equal(fields.side, buy ? 'BUY' : 'SELL')
    assert.equal(fields.quantity, '0.012')
    if (!buy) {
      assert.equal(fields.timeInForce, 'GTC')
      assert.equal(fields.price, '49000')
    }
  }
}

// Compare common fields. CCXT supplies more metadata and preserves raw rows.
function common(task, v, ours, depth) {
  switch (task) {
    case 'ticker':
      assert.ok(v.last > 0)
      return [
        v.last,
        v.bid,
        v.ask,
        v.high24h ?? v.high,
        v.low24h ?? v.low,
        v.volume24h ?? v.baseVolume,
        v.quoteVolume24h ?? v.quoteVolume,
        v.ts ?? v.timestamp,
      ]
    case 'book':
      return [v.bids, v.asks].map((side) => {
        assert.equal(side.length, depth)
        return side.map(([px, size]) => [px, size])
      })
    case 'candles':
      assert.equal(v.length, 100)
      return ours
        ? v.map((c) => [c.ts, c.open, c.high, c.low, c.close, c.volume])
        : v
    case 'trades':
      assert.equal(v.length, 100)
      return v.map((t) => [
        t.id,
        t.side,
        t.price,
        t.size ?? t.amount,
        t.ts ?? t.timestamp,
      ])
    default:
      if (ours)
        assert.equal(v.state, task === 'cancel' ? 'cancelled' : 'accepted')
      if (!ours || task !== 'cancel') assert.equal(v.id, id)
      return id
  }
}

const quick = mode === '--quick'
const duration = quick ? 3000 : 100000
const repeats = quick ? 2 : 12
const warmups = quick ? 1 : 3
const cpu = () => {
  const { user, system } = process.threadCpuUsage()
  return user + system
}
const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b)
  const half = sorted.length / 2
  return (sorted[half] + sorted[half - 1]) / 2
}
const ratio = (a, b) => median(a.map((x, i) => x / b[i]))
console.log('venue,task,round,position,library,calls,cpu_us,wall_us')
for (const venue of ['okx', 'binance']) {
  const raw = JSON.parse(
    readFileSync('src/__tests__/frames/' + venue + '-reads.json'),
  )
  const okx = venue === 'okx'
  const depth = okx ? 400 : 1000
  const data = responses(okx, raw, depth)
  const standard = [
    await pairlens(base, venue, raw, depth),
    await pairlens(branch, venue, raw, depth),
    other(venue, raw, depth),
  ]
  const orders = [...standard]
  try {
    if (!okx)
      orders.push(
        await ygcc(ygccDir, transport(), raw.markets, key, clientOrderId, id),
      )
    for (const task of tasks) {
      const { labels, order } = cpuPanel(venue, task)
      const clients = labels.includes('ygcc') ? orders : standard
      let expected
      const samples = clients.map(() => [])
      const batch = task === 'book' ? 4 : 32
      for (const [i, client] of clients.entries()) {
        const { wire } = client
        selectTransport(client)
        wire.set(data[task])
        const before = wire.calls
        const value = common(task, await client[task](), i < 2, depth)
        assert.equal(wire.calls, before + 1)
        checkWire(wire, okx, task)
        if (i === 0) expected = value
        else assert.deepEqual(value, expected)
      }
      for (let r = -warmups; r < repeats; r++) {
        const cycle = order[(r + order.length) % order.length]
        for (const [position, code] of [...cycle].entries()) {
          const i = Number(code)
          const client = clients[i]
          selectTransport(client)
          const run = client[task]
          const { wire } = client
          // Check call counts, the final signed request and its result outside the clock.
          const before = wire.calls
          let answer,
            elapsed,
            count = 0
          const wall = performance.now()
          const start = cpu()
          do {
            for (let j = 0; j < batch; j++) answer = await run()
            count += batch
            elapsed = cpu() - start
          } while (elapsed < duration)
          const spent = (performance.now() - wall) * 1000
          assert.equal(wire.calls - before, count)
          checkWire(wire, okx, task)
          assert.deepEqual(common(task, answer, i < 2, depth), expected)
          if (r >= 0) {
            samples[i].push(elapsed / count)
            console.log(
              [
                venue,
                task,
                r + 1,
                position + 1,
                labels[i],
                count,
                elapsed,
                spent.toFixed(3),
              ].join(','),
            )
          }
        }
      }
      const [baseline, branchTime, ccxtTime] = samples
      console.error(
        venue,
        task,
        ...samples.map((xs) => median(xs).toFixed(3)),
        (100 * (ratio(branchTime, baseline) - 1)).toFixed(1) + '%',
        ratio(ccxtTime, branchTime).toFixed(2) + 'x',
      )
    }
  } finally {
    for (const client of orders) await client.close()
  }
}
