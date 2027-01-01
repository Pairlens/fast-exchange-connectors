// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Node 24, from the repository root. Supply three separate npm install roots.
// Set RUN to 0, 1 and 2 in fresh processes. Pipe each CSV to a separate file
// for summarize-orders.mjs. Use --burst only to test sensitivity to spacing.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Socket } from 'node:net'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const {
  positionals,
  values: { quick, burst },
} = parseArgs({
  allowPositionals: true,
  options: { quick: { type: 'boolean' }, burst: { type: 'boolean' } },
})
const [dist, specialists, unified, single] = positionals
const run = Number(process.env.RUN ?? 0)
if (positionals.length !== 4 || !Number.isSafeInteger(run) || run < 0)
  throw Error(
    'Usage: RUN=0 node binance-orders.mjs dist specialists-dir ccxt-dir single-dir [--quick] [--burst]',
  )

// Fail closed even if an SDK changes how it selects its transport.
Socket.prototype.connect = () => {
  throw Error('This benchmark is offline.')
}
globalThis.fetch = async () => {
  throw Error('Unexpected HTTP transport.')
}

const json = (...parts) => JSON.parse(readFileSync(resolve(...parts)))
const load = (...parts) => import(pathToFileURL(resolve(...parts)))
function requireVersion(root, name, version) {
  assert.equal(
    json(root, 'node_modules', name, 'package.json').version,
    version,
    name,
  )
}
requireVersion(specialists, 'binance', '3.9.0')
requireVersion(specialists, '@binance/spot', '35.0.3')
requireVersion(specialists, 'axios', '1.23.0')
requireVersion(single, 'binance-api-node', '0.13.11')
requireVersion(unified, 'ccxt', '4.6.0')

const sdk = createRequire(resolve(specialists, 'package.json'))
const { default: ccxt } = await load(unified, 'node_modules/ccxt/js/ccxt.js')
const { markets } = json('src/__tests__/frames/binance-reads.json')
const apiKey = 'offline'
const secret = 'offline-example'
const symbol = 'BTCUSDT'
const sign = (message, key) =>
  createHmac('sha256', key).update(message).digest('hex')

function transport() {
  const wire = {
    calls: 0,
    async fetch(url, init) {
      wire.sent = performance.now()
      wire.calls++
      wire.url = url
      wire.init = init
      return wire.response
    },
    set(text) {
      wire.response = {
        status: 200,
        statusText: 'OK',
        ok: true,
        headers: { forEach() {}, has: () => false, get: () => null },
        text: async () => text,
      }
    },
    connect() {
      throw Error('Unexpected socket')
    },
  }
  return wire
}

async function pairlens() {
  const { createExchange } = await load(dist, 'index.js')
  const { binance } = await load(dist, 'exchanges/binance.js')
  const instrument = binance.markets(['spot'])[0].read(markets)[0]
  assert.equal(instrument.id, symbol)
  const wire = transport()
  // Keep admission active, with enough budget to avoid sleeping.
  const api = createExchange(
    { ...binance, budget: { weight: 1e9, perMs: 1000 } },
    {
      network: wire,
      kinds: ['spot'],
      markets: { from: binance.rest({}), at: Date.now(), list: [instrument] },
    },
  )
  const account = api.connect({ key: { apiKey, secret } })
  const market = { base: 'BTC', quote: 'USDT' }
  const buy = {
    market,
    mode: 'live',
    type: 'market',
    side: 'buy',
    size: { coins: '0.012' },
  }
  const limit = { ...buy, type: 'limit', side: 'sell', price: '49000' }
  return {
    wire,
    market: (clientOrderId) => account.placeOrder({ ...buy, clientOrderId }),
    limit: (clientOrderId) => account.placeOrder({ ...limit, clientOrderId }),
    cancel: (_, id) => account.cancelOrder(market, { id }),
    close: () => api.close(),
  }
}

function unifiedClient() {
  const wire = transport()
  const api = new ccxt.binance({
    apiKey,
    secret,
    fetchImplementation: wire.fetch,
    enableRateLimit: false,
    options: {
      recvWindow: 5000,
      crossMarginPairsData: [],
      isolatedMarginPairsData: [],
    },
  })
  assert.equal(api.fetchImplementation, wire.fetch)
  api.setMarkets([api.parseMarket(markets.symbols[0])])
  const pair = 'BTC/USDT'
  assert.equal(api.market(pair).id, symbol)
  const params = { newOrderRespType: 'RESULT' }
  return {
    wire,
    market: (clientOrderId) =>
      api.createOrder(pair, 'market', 'buy', 0.012, undefined, {
        ...params,
        clientOrderId,
      }),
    limit: (clientOrderId) =>
      api.createOrder(pair, 'limit', 'sell', 0.012, 49000, {
        ...params,
        clientOrderId,
      }),
    cancel: (_, id) => api.cancelOrder(id, pair),
    close: () => api.close(),
  }
}

// The three single-exchange SDKs accept the same Binance order fields.
// The binance package supplies the 5000 ms window by default.
function spotOrders(wire, place, cancel, prefix) {
  const common =
    prefix === undefined ? { symbol, recvWindow: 5000 } : { symbol }
  const params = { ...common, quantity: 0.012, newOrderRespType: 'RESULT' }
  return {
    wire,
    prefix,
    market: (newClientOrderId) =>
      place({ ...params, side: 'BUY', type: 'MARKET', newClientOrderId }),
    limit: (newClientOrderId) =>
      place({
        ...params,
        side: 'SELL',
        type: 'LIMIT',
        price: 49000,
        timeInForce: 'GTC',
        newClientOrderId,
      }),
    cancel: (_, id) => cancel({ ...common, orderId: Number(id) }),
  }
}

function specialist(native) {
  const wire = transport()
  const { MainClient } = sdk('binance')
  const options = {
    api_key: apiKey,
    api_secret: secret,
    customFetchFn: wire.fetch,
    disableTimeSync: true,
  }
  if (native)
    options.customSignMessageFn = async (message, key) => sign(message, key)
  const api = new MainClient(options)
  return spotOrders(
    wire,
    api.submitNewOrder.bind(api),
    api.cancelOrder.bind(api),
    api.getOrderIdPrefix(),
  )
}

function official() {
  const wire = transport()
  // Axios hands the SDK its raw response text for the usual parsing.
  const axios = sdk('axios')
  axios.defaults.adapter = async (config) => {
    wire.sent = performance.now()
    wire.calls++
    wire.url = config.url
    wire.init = {
      method: config.method.toUpperCase(),
      headers: config.headers,
      body: config.data,
    }
    return {
      config,
      data: wire.text,
      status: 200,
      statusText: 'OK',
      headers: {},
    }
  }
  wire.set = (text) => {
    wire.text = text
  }
  const { Spot } = sdk('@binance/spot')
  const api = new Spot({
    configurationRestAPI: { apiKey, apiSecret: secret, retries: 0 },
  }).restAPI
  return spotOrders(
    wire,
    async (order) => (await api.newOrder(order)).data(),
    async (order) => (await api.deleteOrder(order)).data(),
  )
}

function direct() {
  const wire = transport()
  // This SDK imports node-fetch directly. Replace only its transport before
  // loading the client in this process, leaving the installed files intact.
  const pkg = createRequire(resolve(single, 'package.json'))
  const req = createRequire(pkg.resolve('binance-api-node'))
  const path = req.resolve('node-fetch')
  req('node-fetch')
  req.cache[path].exports = wire.fetch
  const api = pkg('binance-api-node').default({ apiKey, apiSecret: secret })
  return spotOrders(wire, api.order.bind(api), api.cancelOrder.bind(api))
}

function reply(job, orderId, clientOrderId) {
  const buy = job === 'market'
  return {
    symbol,
    orderId,
    clientOrderId,
    orderListId: -1,
    transactTime: 1798570800000,
    price: buy ? '0' : '49000',
    origQty: '0.012',
    executedQty: buy ? '0.012' : '0',
    cummulativeQuoteQty: buy ? '576' : '0',
    status: buy ? 'FILLED' : job === 'cancel' ? 'CANCELED' : 'NEW',
    timeInForce: 'GTC',
    type: buy ? 'MARKET' : 'LIMIT',
    side: buy ? 'BUY' : 'SELL',
  }
}

function verify(wire, client, job, expected, value) {
  const { pathname, search } = new URL(wire.url)
  const { body, headers, method } = wire.init
  const cancel = job === 'cancel'
  assert.equal(method, cancel ? 'DELETE' : 'POST')
  assert.equal(pathname, '/api/v3/order')
  assert.equal(new Headers(headers).get('x-mbx-apikey'), apiKey)
  // Binance accepts the signed payload in the query or the body.
  const [message, signature] = (body || search.slice(1)).split('&signature=')
  assert.equal(signature, sign(message, secret))
  const fields = Object.fromEntries(new URLSearchParams(message))
  assert.equal(fields.symbol, symbol)
  assert.equal(fields.recvWindow, '5000')
  const skew = Number(fields.timestamp) - Date.now()
  if (burst) assert.ok(Number(fields.timestamp) > 0)
  else assert.ok(skew > -4900 && skew < 500, 'Timestamp outside test bounds')
  const id = String(expected.orderId)
  if (cancel) assert.equal(fields.orderId, id)
  else {
    assert.equal(fields.newClientOrderId, expected.clientOrderId)
    assert.equal(fields.newOrderRespType, 'RESULT')
    assert.equal(fields.type, expected.type)
    assert.equal(fields.side, expected.side)
    assert.equal(fields.quantity, expected.origQty)
    if (job === 'limit') {
      assert.equal(fields.timeInForce, expected.timeInForce)
      assert.equal(fields.price, expected.price)
    }
  }
  if (client === 'branch') {
    assert.equal(value.state, cancel ? 'cancelled' : 'accepted')
    if (!cancel) assert.equal(value.id, id)
  } else if (client === 'ccxt') assert.equal(value.id, id)
  else {
    assert.equal(value.orderId, expected.orderId)
    assert.equal(value.status, expected.status)
    assert.equal(value.clientOrderId, expected.clientOrderId)
  }
  return skew
}

const clients = {
  branch: await pairlens(),
  ccxt: unifiedClient(),
  sdk: specialist(false),
  'sdk-node-hmac': specialist(true),
  official: official(),
  'api-node': direct(),
}
const labels = Object.keys(clients)
const { prefix } = clients.sdk
assert.equal(prefix.length, clients['sdk-node-hmac'].prefix.length)
// Only the two specialist configurations use their own SDK prefix.
// Make every other client ID the same length.
const neutral = 't'.repeat(prefix.length)
const warmup = quick ? 1 : 4
const rounds = quick ? 1 : 12
const count = quick ? 3 : 300
let sequence = 100000000

async function block(job, label, round, position) {
  const client = clients[label]
  const { wire } = client
  // A monotonic timestamp can otherwise advance faster than wall time.
  if (!burst) {
    const gap = (client.lastStart ?? -Infinity) + 320 - performance.now()
    if (gap > 0) await wait(Math.ceil(gap))
    client.lastStart = performance.now()
  }
  const records = []
  for (let index = 1; index <= count; index++) {
    const id = String(++sequence)
    const clientOrderId = (client.prefix ?? neutral) + id
    const expected = reply(job, sequence, clientOrderId)
    wire.set(JSON.stringify(expected))
    const before = wire.calls
    const start = performance.now()
    const value = await client[job](clientOrderId, id)
    const end = performance.now()
    assert.equal(wire.calls, before + 1)
    assert.ok(wire.sent >= start && wire.sent <= end)
    const skew = verify(wire, label, job, expected, value)
    if (round > 0) {
      const row = [
        job,
        label,
        round,
        position,
        index,
        ((wire.sent - start) * 1000).toFixed(3),
        ((end - start) * 1000).toFixed(3),
      ]
      if (!burst) row.push(skew)
      records.push(row.join(','))
    }
  }
  if (records.length) console.log(records.join('\n'))
}

console.log(
  'job,client,round,position,index,dispatch_us,done_us' +
    (burst ? '' : ',skew_ms'),
)
try {
  for (const job of ['market', 'limit', 'cancel']) {
    for (let r = -warmup; r < rounds; r++) {
      for (let p = 0; p < labels.length; p++) {
        const label = labels[(r + warmup + p + 2 * (run % 3)) % labels.length]
        await block(job, label, r + 1, p + 1)
      }
    }
  }
} finally {
  for (const client of Object.values(clients)) await client.close?.()
}
