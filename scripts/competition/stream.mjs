// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Node 24. Run from the repository root with the same CCXT install as rest.mjs.
// No socket opens. Replace the WebSocket constructor alone, leaving both
// clients' public APIs, stream adapters and message handling in place.
import { requireVersion } from './versions.mjs'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { registerHooks } from 'node:module'
import { setImmediate } from 'node:timers/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [base, branch, dependencies, mode] = process.argv.slice(2)
if (!dependencies || (mode !== undefined && mode !== '--quick'))
  throw Error(
    'Usage: node stream.mjs main/dist dist dependency-directory [--quick]',
  )
const url = (...parts) => pathToFileURL(resolve(...parts))
const info = JSON.parse(
  readFileSync(url(dependencies, 'node_modules/ccxt/package.json')),
)
requireVersion(dependencies, 'ccxt', '4.6.0')
const frames = (name) =>
  JSON.parse(readFileSync('src/__tests__/frames/okx-' + name + '.json'))
const recording = frames('book').filter((x) => x.arg.channel === 'books')
const texts = recording.map((x) => JSON.stringify(x))
const topic = recording[0].arg
const [asset, quote] = topic.instId.split('-')
const symbol = asset + '/' + quote + ':' + quote
// Give both libraries a one-coin contract. Each size can then be checked
// directly against the recording, regardless of the library's native units.
const market = {
  ...frames('reads').swap.data[1],
  instId: topic.instId,
  uly: asset + '-' + quote,
  instFamily: asset + '-' + quote,
  ctValCcy: asset,
  ctVal: '1',
  tickSz: '0.01',
}

let waiting
class Offline extends EventEmitter {
  static OPEN = 1
  static CLOSED = 3
  readyState = 0
  constructor() {
    super()
    assert.ok(waiting, 'Unexpected WebSocket')
    this.join = waiting
    waiting = undefined
    queueMicrotask(() => {
      this.readyState = Offline.OPEN
      this.onopen()
    })
  }
  send(text, options, callback) {
    if (text === 'ping') {
      queueMicrotask(() => this.deliver('pong'))
    } else {
      const { op, args } = JSON.parse(text)
      if (op === 'subscribe') {
        assert.deepEqual(args, [topic])
        assert.ok(this.join, 'Duplicate subscription')
        this.join.resolve(this)
        this.join = undefined
      } else assert.equal(op, 'unsubscribe')
    }
    callback?.()
  }
  deliver(data) {
    if (this.onmessage) this.onmessage({ data })
    else this.emit('message', data, false)
  }
  close() {
    this.readyState = Offline.CLOSED
    queueMicrotask(() => {
      this.emit('close', 1000)
      this.onclose({ code: 1000, reason: '' })
    })
  }
}
Socket.prototype.connect = () => {
  throw Error('This benchmark is offline.')
}
globalThis.WebSocket = Offline
globalThis.fetch = async () => {
  throw Error('Unexpected HTTP request')
}
// CCXT imports ws under Node. Preserve its actual createWebSocketStream.
let replaced = false
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== 'ws') return nextResolve(specifier, context)
    const { url } = nextResolve(specifier, context)
    replaced = true
    const source =
      'export default globalThis.WebSocket; export * from ' +
      JSON.stringify(url)
    return {
      shortCircuit: true,
      url: 'data:text/javascript,' + encodeURIComponent(source),
    }
  },
})
const { default: ccxt } = await import(
  url(dependencies, 'node_modules/ccxt/js/ccxt.js')
)
hook.deregister()
assert.ok(replaced)
console.error(
  'CCXT package',
  info.version,
  'module',
  ccxt.version,
  'Node',
  process.version,
)

async function pairlens(dist) {
  const { createExchange } = await import(url(dist, 'index.js'))
  const { okx } = await import(url(dist, 'exchanges/okx.js'))
  const instrument = okx.markets(['perp'])[0].read({ data: [market] })[0]
  assert.equal(instrument.id, topic.instId)
  assert.equal(instrument.contractSize, 1)
  const api = createExchange(okx, {
    markets: { from: okx.rest({}), at: Date.now(), list: [instrument] },
    bookLevels: 400,
  })
  let done
  const joined = Promise.withResolvers()
  waiting = joined
  api.watchBook(instrument, (book) => {
    const resolve = done
    done = undefined
    resolve(book)
  })
  const socket = await joined.promise
  const next = () =>
    new Promise((resolve) => {
      done = resolve
    })
  const first = next()
  socket.deliver(texts[0])
  check(await first, expected[0])
  return { socket, next, close: () => api.close() }
}

async function other() {
  const api = new ccxt.pro.okx({
    enableRateLimit: false,
    fetchImplementation: globalThis.fetch,
  })
  api.setMarkets([api.parseMarket(market)])
  assert.equal(api.market(symbol).id, topic.instId)
  assert.equal(api.market(symbol).contractSize, 1)
  const joined = Promise.withResolvers()
  waiting = joined
  const first = api.watchOrderBook(symbol, 400)
  const socket = await Promise.race([joined.promise, first])
  socket.deliver(texts[0])
  check(await first, expected[0])
  return {
    socket,
    next: () => api.watchOrderBook(symbol, 400),
    close: () => api.close(),
  }
}

// Independently replay the changes with maps. Read each complete view
// before feeding the next frame because CCXT updates its book in place.
const bids = new Map()
const asks = new Map()
function apply(levels, rows, direction) {
  for (const [px, size] of rows) {
    if (Number(size)) levels.set(Number(px), Number(size))
    else levels.delete(Number(px))
  }
  return [...levels].sort((a, b) => direction * (a[0] - b[0])).slice(0, 400)
}
const expected = recording.map(({ action, data: [row] }) => {
  if (action === 'snapshot') {
    bids.clear()
    asks.clear()
  }
  return {
    bids: apply(bids, row.bids, -1),
    asks: apply(asks, row.asks, 1),
    ts: Number(row.ts),
  }
})
function check(book, wanted) {
  assert.equal(book.ts ?? book.timestamp, wanted.ts)
  for (const side of ['bids', 'asks']) {
    const actual = Array.from(book[side], ([px, size]) => [px, size])
    assert.deepEqual(actual, wanted[side])
  }
}
async function replay({ socket, next }, verify) {
  let book
  for (let i = 0; i < texts.length; i++) {
    const pending = next()
    socket.deliver(texts[i])
    book = await pending
    if (verify) check(book, expected[i])
    else if ((book.ts ?? book.timestamp) !== expected[i].ts)
      throw Error('Missing update')
  }
  return book
}
const quick = mode === '--quick'
const duration = quick ? 5000 : 300000
const repeats = quick ? 2 : 18
const warmups = quick ? 1 : 3
const order = [
  [0, 1, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
  [0, 2, 1],
  [1, 0, 2],
]
const labels = ['main', 'branch', 'ccxt']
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
const clients = [await pairlens(base), await pairlens(branch), await other()]
try {
  for (const client of clients) {
    await replay(client, true)
    await replay(client, true)
  }
  console.log('venue,task,round,position,library,calls,cpu_us,wall_us')
  const samples = clients.map(() => [])
  for (let r = -warmups; r < repeats; r++) {
    for (const [position, i] of order[
      (r + order.length) % order.length
    ].entries()) {
      const client = clients[i]
      // Give socket timers a turn between runs. Under load streams can
      // coalesce events, so wait for each result before delivering the next.
      await setImmediate()
      let book,
        elapsed,
        count = 0
      const wall = performance.now()
      const start = cpu()
      do {
        book = await replay(client, false)
        count += texts.length
        elapsed = cpu() - start
      } while (elapsed < duration)
      const spent = (performance.now() - wall) * 1000
      check(book, expected.at(-1))
      await replay(client, true)
      if (r >= 0) {
        samples[i].push(elapsed / count)
        console.log(
          [
            'okx',
            'stream',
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
    'okx stream',
    ...samples.map((xs) => median(xs).toFixed(3)),
    (100 * (ratio(branchTime, baseline) - 1)).toFixed(1) + '%',
    ratio(ccxtTime, branchTime).toFixed(2) + 'x',
  )
  console.error(
    'Checked',
    1 + (repeats + warmups + 2) * texts.length,
    'full views per client plus each timed timestamp and last book',
  )
} finally {
  for (const client of clients) await client.close()
}
