// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Measure minified ES modules in an offline browser. See docs/performance.md
// for how to install the two optional tools outside this package.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const args = process.argv.slice(2)
const contracts = args[0] === '--contracts'
if (contracts) args.shift()
const [before, after, tools = '.'] = args
if (
  !before ||
  !after ||
  args.length > 3 ||
  args.some((arg) => arg.startsWith('--'))
)
  throw Error(
    'Usage: bench-browser.mjs [--contracts] previous/dist dist [tools directory]',
  )
const load = createRequire(resolve(tools, 'package.json'))
const { build } = load('esbuild')
const { chromium } = load('playwright')

function frames(name) {
  const file = new URL(
    `../src/__tests__/frames/okx-${name}.json`,
    import.meta.url,
  )
  return JSON.parse(readFileSync(file, 'utf8'))
}

async function bundle(dist, file) {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: resolve(dist),
      contents: `export {createExchange} from "./index.js"
export {${file} as okx} from "./exchanges/okx.js"`,
    },
    format: 'esm',
    bundle: true,
    minify: true,
    write: false,
    platform: 'browser',
  })
  return outputFiles[0].text
}

// Playwright runs this whole function in the page. Only the inputs and
// finished timings cross the boundary to Node.
async function compare({ bundles, reads, books, tick, full, contracts }) {
  const rows = books.map((x) => JSON.stringify(x))
  const price = JSON.stringify(tick)
  const check = (ok, message) => {
    if (!ok) throw Error(message)
  }
  const placed = JSON.stringify({
    code: '0',
    msg: '',
    data: [{ ordId: '42', sCode: '0', sMsg: '' }],
  })
  const answer = JSON.stringify(reads.swapTickers)
  const jobs = []
  for (const code of bundles) {
    const url = URL.createObjectURL(
      new Blob([code], { type: 'text/javascript' }),
    )
    const { createExchange, okx } = await import(url)
    URL.revokeObjectURL(url)
    const spot = okx.markets(['spot'])[0].read(reads.spot)[0]
    const list = Array.from({ length: 2000 }, (_, i) => ({
      ...spot,
      base: 'COIN' + i,
      id: 'COIN' + i + '-USDT',
    }))
    const market = { base: list.at(-1).base, quote: spot.quote }
    let receive
    const joined = Promise.withResolvers()
    const ex = createExchange(
      { ...okx, budget: { weight: 1e6, perMs: 10 } },
      {
        paper: true,
        kinds: ['spot'],
        markets: { list, from: okx.rest({}), at: Date.now() },
        network: {
          async fetch(url) {
            const ticker = url.includes('/market/ticker?')
            check(
              ticker ||
                url.includes('/trade/order') ||
                url.includes('/trade/cancel-order'),
              url,
            )
            return {
              ok: true,
              status: 200,
              text: async () => (ticker ? answer : placed),
            }
          },
          async connect(_, events) {
            receive = events.onMessage
            return { send: () => joined.resolve(), close() {} }
          },
        },
      },
    )
    const account =
      full &&
      ex.connect({
        key: { apiKey: 'example', secret: 'example', passphrase: 'example' },
      })
    const order = {
      market,
      clientOrderId: 'test',
      mode: 'paper',
      type: 'market',
      side: 'buy',
      size: { coins: '0.0123' },
    }
    let heard = 0
    let lastBook, lastPrice
    const instrument = { ...spot, id: books[0].arg.instId, contractSize: 1 }
    if (contracts) {
      instrument.kind = 'perp'
      instrument.contractSize = 0.01
    }
    ex.watchBook(instrument, (b) => {
      if (b.bids.length) heard++
      lastBook = b
    })
    ex.watchTicker({ ...spot, id: tick.arg.instId }, (p) => {
      if (p.last > 0) heard++
      lastPrice = p
    })
    const timer = setTimeout(
      () => joined.reject(Error('No subscription arrived')),
      10000,
    )
    await joined.promise
    clearTimeout(timer)
    heard = 0
    const history = rows.map((row) => {
      receive(row)
      return structuredClone(lastBook)
    })
    check(heard === rows.length, 'Missing book update')
    if (contracts) {
      const size = Number(books[0].data[0].bids[0][1])
      check(
        history[0].bids[0][1] === Number((size * 0.01).toPrecision(14)),
        'Incorrect contract size',
      )
    }
    receive(price)
    check(heard === rows.length + 1, 'Missing ticker')
    history.push(structuredClone(lastPrice))
    if (full) {
      history.push(await account.placeOrder(order))
      history.push(await account.cancelOrder(market, { id: '42' }))
    }
    if (jobs.length)
      check(
        JSON.stringify(history) === JSON.stringify(jobs[0].history),
        'Different books, tickers or order replies',
      )
    jobs.push({
      history,
      close: () => ex.close(),
      book(count) {
        heard = 0
        for (let i = 0; i < count; i++) receive(rows[i % rows.length])
        check(heard === count, 'Missing book updates')
      },
      ticker(count) {
        heard = 0
        for (let i = 0; i < count; i++) receive(price)
        check(heard === count, 'Missing tickers')
      },
      async place(count) {
        for (let i = 0; i < count; i++)
          check(
            (await account.placeOrder(order)).state === 'accepted',
            'Order was not accepted',
          )
      },
      async cancel(count) {
        for (let i = 0; i < count; i++)
          check(
            (await account.cancelOrder(market, { id: '42' })).state ===
              'cancelled',
            'Order was not cancelled',
          )
      },
    })
  }

  const times = {}
  const operations = full ? ['book', 'place', 'cancel'] : ['book', 'ticker']
  for (const operation of contracts ? ['book'] : operations) {
    const batch = operation === 'book' || operation === 'ticker' ? 1600 : 400
    const samples = [[], []]
    for (let round = 0; round < 4 + 17; round++) {
      for (let i = 0; i < 2; i++) {
        const index = (round + i) % 2
        const run = jobs[index][operation]
        const start = performance.now()
        let count = 0,
          elapsed
        do {
          await run(batch)
          count += batch
          elapsed = performance.now() - start
        } while (elapsed < 120)
        if (round >= 4) samples[index].push((elapsed * 1000) / count)
      }
    }
    times[operation] = samples
  }
  for (const job of jobs) job.close()
  return times
}

const median = (row) =>
  row.toSorted((a, b) => a - b)[Math.floor(row.length / 2)]
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
})
try {
  console.log('Chromium', browser.version(), before, after)
  console.log('17 alternating pairs in microseconds of wall time')
  for (const file of ['okxPrices', 'okx']) {
    const page = await browser.newPage({ offline: true })
    const errors = []
    page.on('pageerror', (error) => errors.push(error))
    const times = await page.evaluate(compare, {
      bundles: await Promise.all([bundle(before, file), bundle(after, file)]),
      reads: frames('reads'),
      books: frames('book').filter((f) => f.arg.channel === 'books'),
      tick: frames('other').find((f) => f.arg?.channel === 'tickers' && f.data),
      full: file === 'okx',
      contracts,
    })
    if (errors.length) throw errors[0]
    for (const [operation, [a, b]] of Object.entries(times)) {
      const changes = b.map((t, i) => t / a[i] - 1)
      console.log(
        file,
        contracts ? 'fractional-book' : operation,
        median(a).toFixed(3),
        median(b).toFixed(3),
        (median(changes) * 100).toFixed(1) + '%',
        changes.filter((n) => n < 0).length + '/17 faster',
      )
    }
    await page.close()
  }
} finally {
  await browser.close()
}
