// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Run the same offline workloads against any checkout's built dist directory.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const dist = resolve(process.argv[2] ?? 'dist')
const load = (file) => import(pathToFileURL(resolve(dist, file + '.js')))
const { createExchange } = await load('index')
const { okx } = await load('exchanges/okx')
const { OrderKeeper } = await load('core/order-keeper')
const { BookKeeper } = await load('core/book')
const { pagesBack } = await load('core/pages')
const { keepTrades } = await load('core/watch')
const frames = (name) =>
  JSON.parse(
    readFileSync(
      new URL(`../src/__tests__/frames/${name}.json`, import.meta.url),
    ),
  )

const cpu = typeof process.threadCpuUsage === 'function'
function micros() {
  if (!cpu) return performance.now() * 1000
  const { user, system } = process.threadCpuUsage()
  return user + system
}
console.log(
  process.version,
  dist,
  'Median microseconds per operation',
  cpu ? '(main thread CPU)' : '(wall time)',
)
async function measure(name, count, run) {
  const samples = []
  for (let i = 0; i < 9; i++) {
    const start = micros()
    // Give even a sub-microsecond operation enough ticks of the CPU clock.
    let repeats = 0
    let elapsed
    do {
      assert.ok((await run(count)) > 0, name)
      repeats++
      elapsed = micros() - start
    } while (elapsed < 40000)
    if (i >= 2) samples.push(elapsed / (count * repeats))
  }
  console.log(name.padEnd(36), samples.sort((a, b) => a - b)[3].toFixed(3))
}

const reads = frames('okx-reads')
const spot = okx.markets(['spot'])[0].read(reads.spot)[0]
const list = Array.from({ length: 2000 }, (_, i) => ({
  ...spot,
  base: 'COIN' + i,
  id: 'COIN' + i + '-USDT',
}))
const names = list.map(({ base, quote }) => ({ base, quote }))
const market = names.at(-1)
const order = {
  market,
  clientOrderId: 'test',
  mode: 'paper',
  type: 'market',
  side: 'buy',
  size: { coins: '0.0123' },
}
const tickers = JSON.stringify({
  ...reads.spotTickers,
  data: list.map(({ id }) => ({ ...reads.spotTickers.data[0], instId: id })),
})
const answer = JSON.stringify({
  code: '0',
  msg: '',
  data: [{ ordId: '42', sCode: '0', sMsg: '' }],
})
const response = (text) => ({ status: 200, ok: true, text: async () => text })
let receive
const joined = Promise.withResolvers()
const options = {
  paper: true,
  kinds: ['spot'],
  markets: { list, from: okx.rest({}), at: Date.now() },
  network: {
    async fetch(url) {
      if (url.includes('/market/tickers?')) return response(tickers)
      if (url.includes('/market/ticker?'))
        return response(JSON.stringify(reads.swapTickers))
      assert.ok(
        url.includes('/trade/order') || url.includes('/trade/cancel-order'),
        url,
      )
      return response(answer)
    },
    async connect(_, events) {
      receive = events.onMessage
      return { send: () => joined.resolve(), close() {} }
    },
  },
}

const start = () =>
  createExchange({ ...okx, budget: { weight: 1e6, perMs: 10 } }, options)
for (const pairs of [1, 2]) {
  await measure(
    'New exchange and ' + pairs + ' named lookup' + (pairs === 1 ? '' : 's'),
    200,
    async (n) => {
      for (let i = 0; i < n; i++) {
        const ex = start()
        assert.equal(await ex.market(market), list.at(-1))
        if (pairs === 2) assert.equal(await ex.market(names[0]), list[0])
        ex.close()
      }
      return n
    },
  )
}
const exchange = start()
try {
  const account = exchange.connect({
    key: { apiKey: 'example', secret: 'example', passphrase: 'example' },
  })
  await measure('Market lookup among 2,000', 4000, async (n) => {
    let hits = 0
    for (let i = 0; i < n; i++)
      if (
        (await exchange.market(names[i % names.length])) ===
        list[i % names.length]
      )
        hits++
    assert.equal(hits, n)
    return hits
  })
  for (const [label, which] of [
    ['by name', market],
    ['by market', list.at(-1)],
  ]) {
    const request = { ...order, market: which }
    await measure('Check order ' + label, 4000, async (n) => {
      for (let i = 0; i < n; i++)
        assert.equal(await account.checkOrder(request), null)
      return n
    })
    await measure('Place market order ' + label, 1000, async (n) => {
      for (let i = 0; i < n; i++)
        assert.equal((await account.placeOrder(request)).state, 'accepted')
      return n
    })
  }
  await measure('Cancel by exchange id', 1000, async (n) => {
    for (let i = 0; i < n; i++)
      assert.equal(
        (await account.cancelOrder(market, { id: '42' })).state,
        'cancelled',
      )
    return n
  })
  await measure('Fetch 2,000 tickers', 12, async (n) => {
    for (let i = 0; i < n; i++)
      assert.equal((await exchange.tickers()).size, list.length)
    return n
  })

  const books = frames('okx-book').filter(
    (frame) => frame.arg.channel === 'books',
  )
  const tick = frames('okx-other').find(
    (f) => f.arg?.channel === 'tickers' && f.data,
  )
  const texts = books.map((frame) => JSON.stringify(frame))
  const price = JSON.stringify(tick)
  let heard = 0
  exchange.watchBook({ ...spot, id: books[0].arg.instId }, (book) => {
    if (book.bids.length) heard++
  })
  exchange.watchTicker({ ...spot, id: tick.arg.instId }, (ticker) => {
    if (ticker.last > 0) heard++
  })
  await joined.promise
  for (const [name, frames, count] of [
    ['Ticker frame to listener', [price], 20000],
    ['Book frame to listener', texts, 8000],
  ]) {
    await measure(name, count, (n) => {
      heard = 0
      for (let i = 0; i < n; i++) receive(frames[i % frames.length])
      assert.equal(heard, n)
      return heard
    })
  }
} finally {
  exchange.close()
}

const open = {
  id: '1',
  marketId: spot.id,
  side: 'buy',
  type: 'market',
  size: '10',
  filled: '0',
  state: 'open',
}
const fills = Array.from({ length: 100 }, (_, i) => [
  {
    id: String(i),
    orderId: open.id,
    marketId: spot.id,
    side: 'buy',
    price: '35480.35',
    size: '0.001',
    fee: { amount: '0.00002', currency: spot.base },
    ts: 100 + i,
  },
])
const keeper = (say) =>
  new OrderKeeper({
    market: () => spot,
    order: async () => null,
    fills: async () => [],
    say,
  })
await measure('Apply 100 successive fills', 4, (n) => {
  let seen = 0
  for (let i = 0; i < n; i++) {
    const orders = keeper(() => seen++)
    orders.takeOrders([open])
    for (const row of fills) orders.takeFills(row)
    orders.stop()
  }
  assert.equal(seen, n * 101)
  return seen
})

const trades = keepTrades(spot)
let nextId = 0
await measure('Add one trade', 20000, (n) => {
  let seen = 0
  for (let i = 0; i < n; i++)
    seen += trades.add([
      { id: String(++nextId), price: 50, size: 1, ts: nextId, side: 'buy' },
    ]).length
  assert.equal(seen, n)
  return seen
})

for (const depth of [400, 20000]) {
  const book = new BookKeeper()
  const bids = Array.from({ length: depth }, (_, i) => [depth - i, 1])
  const asks = Array.from({ length: depth }, (_, i) => [depth + i + 2, 1])
  const whole = { bids, asks, ts: 1, whole: true }
  await measure(
    `Snapshot, ${depth} per side`,
    depth === 400 ? 2000 : 50,
    (n) => {
      for (let i = 0; i < n; i++) book.take(whole)
      return book.top(500).bids.length
    },
  )
  const updates = [1, 0].map((size) => ({
    bids: [[depth + 1, size]],
    asks: [],
    ts: 2,
  }))
  await measure(
    `Insert/delete and read, ${depth}`,
    depth === 400 ? 20000 : 2000,
    (n) => {
      let sum = 0
      for (let i = 0; i < n; i++) {
        book.take(updates[i % 2])
        sum += book.top(500).bids[0][0]
      }
      assert.equal(sum, n * (depth + 0.5))
      return sum
    },
  )
}
for (const limit of [300, 30000]) {
  const history = Array.from({ length: limit }, (_, ts) => ({ ts }))
  const ask = async ({ before, limit }) => history.slice(before - limit, before)
  await measure(
    `Read ${limit} bars in pages of 300`,
    limit === 300 ? 2000 : 2,
    async (n) => {
      for (let i = 0; i < n; i++) {
        const rows = await pagesBack({
          ask,
          perAsk: () => 300,
          limit,
          until: limit,
          spanMs: 1,
        })
        assert.equal(rows.length, limit)
        assert.equal(rows[0].ts, 0)
      }
      return n
    },
  )
}

// Preallocate inputs so this counts the connector's retained state, including
// the array it shows to a listener, and excludes the decoded wire messages.
if (global.gc) {
  function heap() {
    global.gc()
    global.gc()
    return process.memoryUsage().heapUsed
  }
  function retained(label, count, make) {
    make()
    const saved = []
    const start = heap()
    for (let i = 0; i < count; i++) saved.push(make())
    const end = heap()
    console.log(label.padEnd(36), Math.round((end - start) / saved.length))
    assert.ok(saved.at(-1))
  }
  console.log('Approximate retained heap in bytes per instance')
  const news = Array.from({ length: 1000 }, (_, i) => ({
    ...open,
    id: String(i),
  }))
  const partial = news.map(({ id }) => ({ ...fills[0][0], id, orderId: id }))
  for (const filled of [false, true]) {
    retained(
      filled ? '1,000 orders with one fill each' : '1,000 open orders',
      10,
      () => {
        const orders = keeper(() => {})
        orders.takeList(news)
        if (filled) orders.takeFills(partial)
        return orders
      },
    )
  }
  for (const depth of [400, 20000]) {
    const bids = Array.from({ length: depth }, (_, i) => [depth - i, 1])
    const asks = Array.from({ length: depth }, (_, i) => [depth + i + 2, 1])
    retained('Book, ' + depth + ' per side', depth === 400 ? 1000 : 100, () => {
      const book = new BookKeeper()
      book.take({ whole: true, bids, asks, ts: 123 })
      return [book, book.top(500)]
    })
  }
}
