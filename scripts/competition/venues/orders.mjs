// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Node 24, from the repository root. See README.md for the test schedule.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Socket } from 'node:net'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { requireVersion } from '../versions.mjs'

const {
  positionals,
  values: { quick, control, ids },
} = parseArgs({
  allowPositionals: true,
  options: {
    quick: { type: 'boolean' },
    control: { type: 'string' },
    ids: { type: 'string' },
  },
})
const [venue, dist, unified, peer] = positionals
const paired = control !== undefined
const width = paired ? 4 : 3
const run = Number(process.env.RUN ?? 0)
if (
  positionals.length !== 4 ||
  !['okx', 'bybit'].includes(venue) ||
  !Number.isSafeInteger(run) ||
  run < 0 ||
  run >= width ||
  (paired ? !control || !['ordered', 'mixed'].includes(ids) : ids !== undefined)
)
  throw Error(
    'Usage: RUN=0 node orders.mjs bybit|okx dist/node ccxt-directory ygcc-directory [--control previous/dist/node --ids ordered|mixed] [--quick]',
  )

function offline() {
  throw Error('Only the simulated transport is available.')
}
Socket.prototype.connect = globalThis.fetch = offline
const load = (...parts) => import(pathToFileURL(resolve(...parts)))
const okx = venue === 'okx'
const raw = JSON.parse(
  readFileSync('src/__tests__/frames/' + venue + '-reads.json'),
)
// Use a single instrument in each client's preloaded market table.
const markets = okx
  ? { ...raw.spot, data: raw.spot.data.slice(0, 1) }
  : {
      ...raw.markets,
      result: {
        ...raw.markets.result,
        list: raw.markets.result.list.slice(0, 1),
      },
    }
const symbol = okx ? 'BTC-USDT' : 'ETHBTC'
const market = okx
  ? { base: 'BTC', quote: 'USDT' }
  : { base: 'ETH', quote: 'BTC' }
const price = okx ? '49000' : '0.04'
const coins = '0.012'
const credentials = {
  apiKey: 'offline',
  secret: 'offline-example',
  passphrase: 'example',
}
requireVersion(unified, 'ccxt')
requireVersion(peer, '@ygcc/ygcc')

// Each client receives the same serialized body over its fetch boundary.
const reply = {
  status: 200,
  statusText: 'OK',
  ok: true,
  headers: { forEach() {}, has: () => false, get: () => null },
  text: async () => current.text,
}
let current
async function fetch(url, init) {
  if (!current) {
    assert.equal(init.method, 'GET')
    const { pathname } = new URL(url)
    if (!okx && pathname === '/v5/user/query-api')
      return {
        ...reply,
        text: async () =>
          JSON.stringify({ retCode: 0, retMsg: 'OK', result: { uta: 1 } }),
      }
    assert.equal(
      pathname,
      okx ? '/api/v5/public/instruments' : '/v5/market/instruments-info',
    )
    return { ...reply, text: async () => JSON.stringify(markets) }
  }
  current.sent = performance.now()
  current.calls++
  current.url = url
  current.init = init
  return reply
}

async function pairlens(dist) {
  const { createExchange } = await load(dist, 'index.js')
  const adapter = (await load(dist, 'exchanges', venue + '.js'))[venue]
  const instrument = adapter.markets(['spot'])[0].read(markets)[0]
  assert.equal(instrument.id, symbol)
  assert.ok(instrument.open)
  // Keep the admission path, but allow a full block without a budget reset.
  const api = createExchange(
    { ...adapter, budget: { weight: 1e9, perMs: 1000 } },
    {
      kinds: ['spot'],
      network: { fetch, connect: offline },
      markets: { from: adapter.rest({}), at: Date.now(), list: [instrument] },
    },
  )
  const account = api.connect({ key: { ...credentials } })
  if (!okx) assert.equal(await account.check(), null)
  const buy = {
    market,
    mode: 'live',
    type: 'market',
    side: 'buy',
    size: { coins },
  }
  const sell = { ...buy, type: 'limit', side: 'sell', price }
  return {
    market: ({ cid }) => account.placeOrder({ ...buy, clientOrderId: cid }),
    limit: ({ cid }) => account.placeOrder({ ...sell, clientOrderId: cid }),
    cancel: ({ id }) => account.cancelOrder(market, { id }),
    close: () => api.close(),
  }
}
async function ccxt() {
  const { default: sdk } = await load(unified, 'node_modules/ccxt/js/ccxt.js')
  const api = new sdk[venue]({
    apiKey: credentials.apiKey,
    secret: credentials.secret,
    password: credentials.passphrase,
    fetchImplementation: fetch,
    enableRateLimit: false,
    options: okx
      ? { createOrder: 'privatePostTradeOrder' }
      : {
          recvWindow: 5000,
          enableUnifiedAccount: true,
          enableUnifiedMargin: false,
        },
  })
  assert.equal(api.fetchImplementation, fetch)
  api.setMarkets(
    okx ? [api.parseMarket(markets.data[0])] : await api.fetchSpotMarkets(),
  )
  const pair = market.base + '/' + market.quote
  assert.equal(api.market(pair).id, symbol)
  return {
    market: ({ cid }) =>
      api.createOrder(pair, 'market', 'buy', +coins, undefined, {
        clientOrderId: cid,
      }),
    limit: ({ cid }) =>
      api.createOrder(
        pair,
        'limit',
        'sell',
        +coins,
        +price,
        okx
          ? { clientOrderId: cid }
          : { clientOrderId: cid, timeInForce: 'GTC' },
      ),
    cancel: ({ id }) => api.cancelOrder(id, pair),
    close: () => api.close(),
  }
}
async function ygcc() {
  const sdk = createRequire(resolve(peer, 'package.json'))('@ygcc/ygcc')
  globalThis.fetch = fetch
  const Adapter = okx ? sdk.Okx : sdk.Bybit
  const api = new Adapter({ ...credentials, enableRateLimit: false })
  const all = await api.loadMarkets()
  assert.equal(all[symbol].active, true)
  return {
    market: ({ cid }) =>
      api.createOrder(
        symbol,
        'MARKET',
        'BUY',
        +coins,
        undefined,
        okx
          ? { clientOrderId: cid, tgtCcy: 'base_ccy' }
          : { orderLinkId: cid, marketUnit: 'baseCoin' },
      ),
    limit: ({ cid }) =>
      api.createOrder(
        symbol,
        'LIMIT',
        'SELL',
        +coins,
        +price,
        okx ? { clientOrderId: cid } : { orderLinkId: cid },
      ),
    cancel: ({ id }) =>
      api.cancelOrder(id, symbol, okx ? {} : { orderFilter: 'Order' }),
    close: () => {
      globalThis.fetch = offline
    },
  }
}
let serial = 10000000 + run * 1000000
function row() {
  const n = serial++
  // A permutation of 32-bit integers keeps client IDs distinct without
  // relying on their insertion order. Generate all strings outside timing.
  const mixed = ids === 'mixed'
  const x = mixed
    ? (Math.imul(n, 0x9e3779b1) >>> 0).toString(16).padStart(8, '0')
    : String(n)
  const cid = 'client' + x
  const id =
    mixed && !okx
      ? x + '-0aed-4b2b-a242-b2c2' + x
      : '9000000000' + String(serial)
  const data = okx
    ? {
        code: '0',
        msg: '',
        data: [{ ordId: id, clOrdId: cid, sCode: '0', sMsg: '' }],
      }
    : {
        retCode: 0,
        retMsg: 'OK',
        result: { orderId: id, orderLinkId: cid },
        retExtInfo: {},
        time: Date.now(),
      }
  return {
    cid,
    id,
    text: JSON.stringify(data),
    start: 0,
    sent: 0,
    end: 0,
    calls: 0,
    url: '',
    init: null,
    value: null,
  }
}

function verify(
  { cid, id, start, sent, end, calls, url, init, value },
  client,
  job,
  from,
  to,
) {
  assert.equal(calls, 1)
  assert.ok(start <= sent && sent <= end)
  const { headers, body, method } = init
  assert.equal(method, 'POST')
  const { pathname } = new URL(url)
  const h = new Headers(headers)
  const mac = createHmac('sha256', credentials.secret)
  const buy = job === 'market'
  const cancel = job === 'cancel'
  const fields = JSON.parse(body)
  let timestamp
  if (quick) console.error(client, job, url, JSON.stringify(fields))
  if (okx) {
    assert.equal(
      url,
      'https://www.okx.com/api/v5/trade/' + (cancel ? 'cancel-order' : 'order'),
    )
    assert.equal(h.get('ok-access-key'), credentials.apiKey)
    assert.equal(h.get('ok-access-passphrase'), credentials.passphrase)
    const ts = h.get('ok-access-timestamp')
    timestamp = Date.parse(ts)
    assert.equal(
      h.get('ok-access-sign'),
      mac.update(ts + method + pathname + body).digest('base64'),
    )
    // CCXT also sends tgtCcy for a limit sell, which already uses base units.
    const received =
      job === 'limit' ? { tgtCcy: 'base_ccy', ...fields } : fields
    assert.deepEqual(
      received,
      cancel
        ? { instId: symbol, ordId: id }
        : {
            instId: symbol,
            tdMode: 'cash',
            side: buy ? 'buy' : 'sell',
            ordType: job,
            sz: coins,
            clOrdId: cid,
            tgtCcy: 'base_ccy',
            ...(!buy && { px: price }),
          },
    )
  } else {
    assert.equal(
      url,
      'https://api.bybit.com/v5/order/' + (cancel ? 'cancel' : 'create'),
    )
    const ts = h.get('x-bapi-timestamp')
    timestamp = Number(ts)
    assert.equal(h.get('x-bapi-api-key'), credentials.apiKey)
    assert.equal(h.get('x-bapi-recv-window'), '5000')
    assert.equal(
      h.get('x-bapi-sign'),
      mac.update(ts + credentials.apiKey + '5000' + body).digest('hex'),
    )
    if (cancel) {
      assert.deepEqual(fields, {
        symbol,
        category: 'spot',
        orderId: id,
        orderFilter: 'Order',
      })
    } else {
      assert.deepEqual(fields, {
        category: 'spot',
        symbol,
        side: buy ? 'Buy' : 'Sell',
        orderType: buy ? 'Market' : 'Limit',
        qty: coins,
        orderLinkId: cid,
        ...(buy ? { marketUnit: 'baseCoin' } : { price, timeInForce: 'GTC' }),
      })
    }
  }
  assert.ok(timestamp > from - 4900 && timestamp < to + 500)
  const ours = client === 'pairlens' || client === 'control'
  if (ours) assert.equal(value.state, cancel ? 'cancelled' : 'accepted')
  if (!ours || !cancel) assert.equal(value.id, id)
}

const all = {
  pairlens: await pairlens(dist),
  ...(paired ? { control: await pairlens(control) } : {}),
  ccxt: await ccxt(),
  ygcc: await ygcc(),
}
const clients = Object.keys(all)
const lines = [
  'venue,run,job,client,round,position,index,dispatch_us,done_us,block_cpu_us' +
    (paired ? ',ids' : ''),
]
const count = quick ? 1 : 200
const starts = {}
async function block(job, client, round, position) {
  // All four clients receive exactly the same ID sequence for this block.
  if (paired)
    serial =
      10000000 +
      run * 1000000 +
      ['market', 'limit', 'cancel'].indexOf(job) * 100000 +
      (round + width) * count
  const batch = Array.from({ length: count }, row)
  const call = all[client][job]
  // A connector may issue a strictly increasing millisecond timestamp.
  // Leave one millisecond per call between starts for each client.
  if (!quick && starts[client]) {
    const gap = starts[client] + count + 10 - performance.now()
    if (gap > 0) await wait(Math.ceil(gap))
  }
  starts[client] = performance.now()
  const from = Date.now()
  const before = process.cpuUsage()
  for (const r of batch) {
    current = r
    r.start = performance.now()
    r.value = await call(r)
    r.end = performance.now()
  }
  const { user, system } = process.cpuUsage(before)
  const to = Date.now()
  current = undefined
  for (const [index, r] of batch.entries()) {
    verify(r, client, job, from, to)
    if (round >= 0)
      lines.push(
        [
          venue,
          run,
          job,
          client,
          round,
          position,
          index,
          ((r.sent - r.start) * 1000).toFixed(3),
          ((r.end - r.start) * 1000).toFixed(3),
          index === 0 ? user + system : '',
          ...(paired ? [ids] : []),
        ].join(','),
      )
  }
}
try {
  for (const job of ['market', 'limit', 'cancel']) {
    for (let round = quick ? 0 : -width; round < (quick ? 1 : 12); round++) {
      for (let pos = 0; pos < width; pos++) {
        await block(
          job,
          clients[(run + round + width + pos) % width],
          round,
          pos,
        )
      }
    }
  }
} finally {
  for (const client of Object.values(all)) await client.close()
}
console.log(lines.join('\n'))
