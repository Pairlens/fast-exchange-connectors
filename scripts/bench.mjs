// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Run the same offline workloads against any checkout's built dist directory.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const frames = (name) =>
  JSON.parse(
    readFileSync(
      new URL(`../src/__tests__/frames/${name}.json`, import.meta.url),
    ),
  )

// With two paths, alternate which build goes first. A single slow run
// should not determine which version appears faster.
const args = process.argv.slice(2)
const modes = args.filter((arg) => arg.startsWith('--'))
const paths = args.filter((arg) => !arg.startsWith('--'))
const contracts = modes.includes('--contracts')
const onlyFrames = contracts || modes.includes('--frames')
const onlyBooks = modes.includes('--books')
const onlySockets = modes.includes('--socket-orders')
const fresh = modes.includes('--fresh-account')
const onlySigned = fresh || modes.includes('--signed')
if (
  paths.length > 2 ||
  modes.length > 1 ||
  (modes.length && !onlyFrames && !onlyBooks && !onlySigned && !onlySockets)
)
  throw Error(
    'Usage: bench.mjs [--frames | --books | --contracts | --signed | --fresh-account | --socket-orders] [dist [other/dist]]',
  )
if (!paths.length) paths.push('dist')
const paired = paths.length === 2
const cpu =
  !process.versions.bun && typeof process.threadCpuUsage === 'function'
const rounds = onlyFrames ? 25 : paired ? 15 : 7
const warmup = paired || onlyFrames ? 4 : 2
const memoryRounds = paired ? 5 : 1
const clock = () => {
  if (!cpu) return performance.now() * 1000
  const { user, system } = process.threadCpuUsage()
  return user + system
}

function median(samples) {
  return samples.toSorted((a, b) => a - b)[Math.floor(samples.length / 2)]
}

async function measure(jobs) {
  const { name, count } = jobs[0]
  const stream = name.endsWith('frame to listener')
  if (onlyFrames && !stream) return
  // Stream changes are comparatively small. Sample long enough to make
  // the clock's resolution a small fraction of each measurement.
  const duration = stream ? 300_000 : paired ? 100_000 : 40_000
  const samples = jobs.map(() => [])
  for (let round = 0; round < rounds + warmup; round++) {
    for (let j = 0; j < jobs.length; j++) {
      const index = (round + j) % jobs.length
      const { run } = jobs[index]
      const start = clock()
      let elapsed,
        total = 0
      do {
        assert.ok((await run(count)) > 0, name)
        total += count
        elapsed = clock() - start
      } while (elapsed < duration)
      if (round >= warmup) samples[index].push(elapsed / total)
    }
  }
  const times = samples.map((row) => median(row).toFixed(3).padStart(10))
  if (paired) {
    const changes = samples[1].map((time, i) => time / samples[0][i] - 1)
    times.push(
      (100 * median(changes)).toFixed(1) + '%',
      changes.filter((x) => x < 0).length + '/' + rounds + ' faster',
    )
  }
  console.log(name.padEnd(36), ...times)
}

function heap() {
  global.gc()
  global.gc()
  const { heapUsed, arrayBuffers } = process.memoryUsage()
  return heapUsed + arrayBuffers
}

async function retained({ count, make, use, close }) {
  const warm = make(0)
  if (use) await use(warm)
  close?.(warm)
  const saved = []
  const start = heap()
  for (let i = 0; i < count; i++) saved.push(make(i))
  if (use) for (const value of saved) await use(value)
  const end = heap()
  assert.ok(saved.at(-1))
  if (close) for (const value of saved) close(value)
  return Math.round((end - start) / saved.length)
}

const job = (name, count, run) => ({ name, count, run })
async function* workloads(dist) {
  const load = (file) => import(pathToFileURL(resolve(dist, file + '.js')))
  const { createExchange } = await load('index')
  if (onlyBooks) {
    const { replayBooks } = await import('./book-replay.mjs')
    return yield* replayBooks(load, frames, createExchange)
  }
  if (onlySigned) {
    const { signedRequests } = await import('./signed-requests.mjs')
    return yield* signedRequests(load, createExchange, fresh)
  }
  if (onlySockets) {
    const { socketOrders } = await import('./socket-requests.mjs')
    return yield* socketOrders(load, createExchange)
  }
  const venue = await load('exchanges/okx')
  const okx = onlyFrames ? venue.okxPrices : venue.okx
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
  const reply = (ordId) =>
    JSON.stringify({
      code: '0',
      msg: '',
      data: [{ ordId, sCode: '0', sMsg: '' }],
    })
  let answer = reply('42')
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
    yield job(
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
    if (!onlyFrames) {
      const account = exchange.connect({
        key: { apiKey: 'example', secret: 'example', passphrase: 'example' },
      })
      yield job('Market lookup among 2,000', 4000, async (n) => {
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
        yield job('Check order ' + label, 4000, async (n) => {
          for (let i = 0; i < n; i++)
            assert.equal(await account.checkOrder(request), null)
          return n
        })
        yield job('Place market order ' + label, 1000, async (n) => {
          for (let i = 0; i < n; i++)
            assert.equal((await account.placeOrder(request)).state, 'accepted')
          return n
        })
      }
      yield job('Cancel by exchange id', 1000, async (n) => {
        for (let i = 0; i < n; i++)
          assert.equal(
            (await account.cancelOrder(market, { id: '42' })).state,
            'cancelled',
          )
        return n
      })
      // Reusing a client id never exercises eviction in a busy account.
      // Fill the history first, then use new ids on both sides of each request.
      let next = 1000
      const request = { ...order, market: list.at(-1) }
      const place = async (n) => {
        for (let i = 0; i < n; i++) {
          const id = String(++next)
          request.clientOrderId = 'c' + id
          answer = reply(id)
          const result = await account.placeOrder(request)
          assert.equal(result.state, 'accepted')
          assert.equal(result.id, id)
        }
        return n
      }
      await place(5000)
      yield job('Place with new IDs at capacity', 500, place)
      answer = reply('42')
      yield job('Fetch 2,000 tickers', 12, async (n) => {
        for (let i = 0; i < n; i++)
          assert.equal((await exchange.tickers()).size, list.length)
        return n
      })
    }

    const books = frames('okx-book').filter(
      (frame) => frame.arg.channel === 'books',
    )
    const tick = frames('okx-other').find(
      (f) => f.arg?.channel === 'tickers' && f.data,
    )
    const texts = books.map((frame) => JSON.stringify(frame))
    const price = JSON.stringify(tick)
    let heard = 0
    let last
    const instrument = { ...spot, id: books[0].arg.instId }
    // Keep the original replay intact. The optional run exercises conversion
    // on the same updates with a synthetic contract worth 0.01 coins.
    if (contracts) {
      instrument.kind = 'perp'
      instrument.contractSize = 0.01
    }
    exchange.watchBook(instrument, (book) => {
      last = book
      if (book.bids.length) heard++
    })
    exchange.watchTicker({ ...spot, id: tick.arg.instId }, (ticker) => {
      if (ticker.last > 0) heard++
    })
    await joined.promise
    // Compare the entire view after every frame outside the timed section.
    heard = 0
    const history = texts.map((text) => {
      receive(text)
      return structuredClone(last)
    })
    assert.equal(heard, texts.length)
    if (contracts) {
      const size = Number(books[0].data[0].bids[0][1])
      assert.equal(history[0].bids[0][1], Number((size * 0.01).toPrecision(14)))
    }
    yield { history }
    const cases = contracts
      ? [['Fractional book frame to listener', texts, 8000]]
      : [
          ['Ticker frame to listener', [price], 20000],
          ['Book frame to listener', texts, 8000],
        ]
    for (const [name, frames, count] of cases) {
      yield job(name, count, (n) => {
        heard = 0
        for (let i = 0; i < n; i++) receive(frames[i % frames.length])
        assert.equal(heard, n)
        return heard
      })
    }
  } finally {
    exchange.close()
  }

  if (onlyFrames) return

  const {
    OrderKeeper,
    createOrderKeeper = (options) => new OrderKeeper(options),
  } = await load('core/order-keeper')
  const { BookKeeper } = await load('core/book')
  const { pagesBack } = await load('core/pages')
  const { keepTrades, foldedSource } = await load('core/watch')
  const traded = await load('core/traded')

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
    createOrderKeeper({
      market: () => spot,
      order: async () => null,
      fills: async () => [],
      say,
    })
  const many = Array.from({ length: 4000 }, (_, i) => ({
    ...open,
    id: String(i),
    ownId: 'client-' + i,
  }))
  const news = many.slice(0, 1000)
  // The first stop must not turn every later order into a history scan.
  const mixed = news.map((order, i) =>
    i % 50 ? order : { ...order, trigger: { kind: 'stop', price: '42000' } },
  )
  for (const [label, updates] of [
    ['Apply 1,000 order updates', news],
    ['Apply 1,000 updates with 20 stops', mixed],
    ['Apply 4,000 open orders', many],
  ]) {
    yield job(label, updates === many ? 1 : 4, (n) => {
      let seen = 0
      for (let i = 0; i < n; i++) {
        const orders = keeper(() => seen++)
        orders.takeOrders(updates)
        orders.stop()
      }
      assert.equal(seen, n * updates.length)
      return seen
    })
  }
  // Update existing orders. The exchange may omit a field on the next
  // message, and the listener must still see the original client id.
  {
    const initial = news.map((order) => ({
      ...order,
      type: 'limit',
      price: '35500',
      reduceOnly: false,
      createdAt: 100,
    }))
    const changes = ['35490', '35480'].map((price) =>
      initial.map((order) => ({
        ...order,
        ownId: undefined,
        price,
        size: undefined,
        paired: undefined,
        averagePrice: null,
        fee: null,
        updatedAt: 200,
      })),
    )
    let seen = 0
    let last
    const orders = keeper((order) => {
      seen++
      last = order
    })
    orders.takeOrders(initial)
    yield job('Revise 1,000 existing orders', 2, (n) => {
      seen = 0
      for (let i = 0; i < n; i++) orders.takeOrders(changes[i % 2])
      assert.equal(seen, n * initial.length)
      assert.equal(last.clientOrderId, initial.at(-1).ownId)
      assert.equal(last.size, open.size)
      return seen
    })
    orders.stop()
  }
  yield job('Apply 100 successive fills', 4, (n) => {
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
  yield job('Add one trade', 20000, (n) => {
    let seen = 0
    for (let i = 0; i < n; i++)
      seen += trades.add([
        { id: String(++nextId), price: 50, size: 1, ts: nextId, side: 'buy' },
      ]).length
    assert.equal(seen, n)
    return seen
  })

  // An hourly chart made from 300 hours of minute bars. Change just the
  // last minute so that no wall clock timer or backfill is needed.
  const minutes = Array.from({ length: 18000 }, (_, i) => ({
    ts: i * 60000,
    open: 1,
    high: 4,
    low: 1,
    close: 2,
    volume: 1,
  }))
  const batch = {
    trades: [{ ...fills[0][0], ts: minutes.at(-1).ts, size: 1, price: 8 }],
  }
  let deliver
  const deps = {
    file: { watchTrades: () => ({ topics: [{ name: 'trades' }] }) },
    pool: () => ({
      listen(_, listener) {
        deliver = listener.hear
        return () => {}
      },
    }),
  }
  // The trade and price paths had separate sources in 0.2.3.
  const source = traded.candleSource ?? traded.tradedSource
  const chart = foldedSource({ timeframe: '1h', source: '1m' }, (wanted) =>
    source(deps, spot, '1m', async () => minutes, wanted),
  )
  const ready = Promise.withResolvers()
  let volume = 0
  const stop = chart.start({
    state() {},
    say({ candles, whole }) {
      volume = candles.at(-1).volume
      if (whole) ready.resolve()
    },
  })
  try {
    await ready.promise
    deliver(batch)
    assert.equal(volume, 61)
    yield { history: chart.now() }
    yield job('Update one hour in 18,000 minutes', 200, (n) => {
      const before = volume
      for (let i = 0; i < n; i++) deliver(batch)
      assert.equal(volume, before + n)
      return n
    })
  } finally {
    stop()
  }

  for (const depth of [400, 20000]) {
    const book = new BookKeeper()
    const bids = Array.from({ length: depth }, (_, i) => [depth - i, 1])
    const asks = Array.from({ length: depth }, (_, i) => [depth + i + 2, 1])
    const whole = { bids, asks, ts: 1, whole: true }
    yield job(`Snapshot, ${depth} per side`, depth === 400 ? 2000 : 50, (n) => {
      for (let i = 0; i < n; i++) book.take(whole)
      return book.top(500).bids.length
    })
    const updates = [1, 0].map((size) => ({
      bids: [[depth + 1, size]],
      asks: [],
      ts: 2,
    }))
    yield job(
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
    const ask = async ({ before, limit }) =>
      history.slice(before - limit, before)
    yield job(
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

  {
    const newest = Array.from({ length: 300 }, (_, i) => ({ ts: 299 - i }))
    const page = {
      ask: async () => newest,
      perAsk: () => 300,
      limit: 300,
      until: 300,
      spanMs: 1,
    }
    yield job('Read 300 bars, newest first', 2000, async (n) => {
      for (let i = 0; i < n; i++) {
        const rows = await pagesBack(page)
        assert.equal(rows[0].ts, 0)
        assert.equal(rows.length, 300)
        assert.equal(rows[299].ts, 299)
      }
      assert.equal(newest[0].ts, 299)
      return n
    })
  }
  {
    const { createRequestLimiter } = await load('core/limiter')
    // Let a mixed queue run through several budget windows on a virtual clock.
    let time = 0
    const limiter = createRequestLimiter({
      capacity: 32,
      windowMs: 1000,
      now: () => time,
      delay: async (ms) => {
        time += ms
      },
    })
    const requests = new Array(128)
    yield job('Admit a burst of 128 requests', 16, async (n) => {
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < requests.length; j++)
          requests[j] = limiter.acquire(1, j % 2 === 0)
        await Promise.all(requests)
      }
      assert.equal(limiter.waiting(), 0)
      return n
    })
  }
  {
    const { createOutcomes } = await load('core/outcomes')
    const outcomes = createOutcomes([])
    const ids = Array.from({ length: 500 }, (_, i) => 'event-' + i)
    outcomes.learn(
      ids.map((id) => ({
        ...spot,
        id,
        kind: 'outcome',
        outcome: {
          label: 'Yes',
          question: id,
          event: id,
          paid: 0,
          endsAt: null,
        },
      })),
    )
    yield job('Resolve 500 cached outcomes', 100, async (n) => {
      for (let i = 0; i < n; i++) {
        const found = await outcomes.find(ids)
        assert.equal(found.length, ids.length)
        assert.equal(found[0].id, ids[0])
        assert.equal(found.at(-1).id, ids.at(-1))
      }
      return n
    })
  }

  // Preallocate inputs so this counts the connector's retained state, including
  // the array it shows to a listener, and excludes the decoded wire messages.
  if (global.gc) {
    const held = (name, count, make, use, close) => ({
      name,
      count,
      make,
      use,
      close,
    })
    const keys = Array.from({ length: 1000 }, () => ({
      apiKey: 'example',
      secret: 'example',
      passphrase: 'example',
    }))
    const place = async (account) => {
      assert.equal(
        (await account.placeOrder({ ...order, market: spot })).state,
        'accepted',
      )
    }
    // Measure the feed itself, without a socket or a separate copy of the
    // whole venue's market list in the older package.
    const watched = () =>
      createExchange(
        {
          ...okx,
          account: { ...okx.account, watch: () => [], streamsOpenOrders: true },
          budget: { weight: 1e6, perMs: 10 },
        },
        {
          ...options,
          markets: { ...options.markets, list: [spot], at: Date.now() },
        },
      )
    const listen = (account) =>
      new Promise((resolve, reject) => {
        account.watchOrders(
          () => {},
          (state) => {
            if (state.is === 'live') resolve()
            else if (state.is !== 'starting') reject(state.error)
          },
        )
      })
    for (const [label, use, create = start] of [
      ['Idle account'],
      [
        'Account after one cancellation',
        async (account) => {
          assert.equal(
            (await account.cancelOrder(spot, { id: '42' })).state,
            'cancelled',
          )
        },
      ],
      ['Account after one order', place],
      ['Watching orders', listen, watched],
      [
        'Watching after one order',
        async (account) => {
          await listen(account)
          await place(account)
        },
        watched,
      ],
    ]) {
      const host = create()
      try {
        yield held(
          label,
          keys.length,
          (i) => host.connect({ key: keys[i] }),
          use,
          (account) => account.close(),
        )
      } finally {
        host.close()
      }
    }
    const partial = news.map(({ id }) => ({ ...fills[0][0], id, orderId: id }))
    for (const filled of [false, true]) {
      yield held(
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
      yield held(
        'Book, ' + depth + ' per side',
        depth === 400 ? 1000 : 100,
        () => {
          const book = new BookKeeper()
          book.take({ whole: true, bids, asks, ts: 123 })
          return [book, book.top(500)]
        },
      )
    }

    // Measure the standalone session separately from a pool. Share the
    // caller's callbacks, and let every mock connection finish opening.
    const { SocketSession } = await load('core/session')
    const ignore = () => {}
    const settings = {
      url: () => 'wss://offline',
      onMessage: ignore,
      connect: async () => ({ send: ignore, close: ignore }),
    }
    const spec = { state: null, subscribe: ignore, unsubscribe: ignore }
    const subscribe = async (session) => {
      session.acquire('book', spec, ignore)
      await new Promise((resolve) => setImmediate(resolve))
      assert.ok(session.isReady)
    }
    for (const [name, use] of [
      ['Idle socket session'],
      ['Socket session with one key', subscribe],
    ]) {
      yield held(
        name,
        2000,
        () => new SocketSession(settings),
        use,
        (session) => session.destroy(),
      )
    }

    // Keep the queue alive after its caller lets go of a private response.
    // Each read must have its own result for retained bytes to be visible.
    const { inTurn } = await load('core/asker')
    const listOrders = async () =>
      Array.from({ length: 1000 }, (_, id) => ({ id, amount: 1.5 }))
    yield held(
      'Signed read queue after 1,000 rows',
      200,
      () => inTurn(listOrders),
      async (ask) => {
        assert.equal((await ask({ signed: true }, ignore)).length, 1000)
        await new Promise((resolve) => setImmediate(resolve))
      },
    )
  }
}
console.log(
  process.versions.bun
    ? 'Bun ' + process.versions.bun
    : process.versions.deno
      ? 'Deno ' + process.versions.deno
      : 'Node ' + process.version,
  ...paths,
)
console.log(
  rounds,
  'samples in microseconds of',
  cpu ? 'thread CPU' : 'wall time',
)
if (paired)
  console.log('The change is the median of the paired differences in percent.')
const suites = paths.map((path) => workloads(resolve(path)))
let memory = false
try {
  while (true) {
    const rows = await Promise.all(suites.map((s) => s.next()))
    if (rows[0].done) break
    const jobs = rows.map((r) => r.value)
    const { name, history, make } = jobs[0]
    if (history) {
      if (paired) assert.deepEqual(jobs[1].history, history)
      continue
    }
    if (!make) await measure(jobs)
    else {
      if (!memory)
        console.log(
          'Approximate retained bytes per instance, including array buffers, over',
          memoryRounds,
          memoryRounds === 1 ? 'sample' : 'samples',
        )
      memory = true
      const bytes = jobs.map(() => [])
      for (let round = 0; round < memoryRounds; round++) {
        for (let j = 0; j < jobs.length; j++) {
          const index = (round + j) % jobs.length
          bytes[index].push(await retained(jobs[index]))
        }
      }
      console.log(name.padEnd(36), ...bytes.map(median))
    }
  }
} finally {
  await Promise.all(suites.map((s) => s.return()))
}
