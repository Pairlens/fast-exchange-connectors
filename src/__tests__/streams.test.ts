// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** What watching brings, also when history is late or the connection breaks. */
import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'
import { createExchange } from '../core/exchange'
import { foldCandles, keepTrades, readTrades, startOf } from '../core/watch'
import { FakeNet, market, pretend, topic, until, wait } from './pretend'
import type { Exchange } from '../core/exchange'
import type { BookNews, ExchangeFile } from '../format'
import type {
  Book,
  Candle,
  CandleNews,
  Market,
  Ticker,
  Timeframe,
  Trade,
} from '../types'

const MINUTE = 60_000
const now = Math.floor(Date.now() / MINUTE) * MINUTE

let open: Exchange | null = null
afterEach(() => open?.close())

function start(more: Partial<ExchangeFile> = {}) {
  const net = new FakeNet()
  const exchange = createExchange(pretend(more), { network: net.network })
  open = exchange
  return {
    net,
    exchange,
    connected: () =>
      until(() => net.sockets.length > 0 && net.socket.sent.length > 0),
    again: () =>
      until(() => net.sockets.length > 1 && net.socket.sent.length > 0),
  }
}

/** The candle of `ago` minutes ago. */
const bar = (ago: number, volume = 1, close = 10): Candle => ({
  ts: now - ago * MINUTE,
  open: 10,
  high: 11,
  low: 9,
  close,
  volume,
})
const bars = (from: number, to: number) =>
  Array.from({ length: from - to + 1 }, (_, i) => bar(from - i))
const minutesAgo = (candles: Array<Candle>) =>
  candles.map(({ ts }) => (now - ts) / MINUTE)

describe('candles', () => {
  const live = (...candles: Array<Candle>) => ({ on: 'candles:AUSD', candles })
  const watch = (exchange: Exchange, of: Market = market('A')) => {
    const heard: Array<CandleNews> = []
    const states: Array<string> = []
    exchange.watchCandles(
      of,
      '1m',
      (news) => heard.push(news),
      ({ is }) => states.push(is),
    )
    return { heard, states }
  }

  it('begin with history, and what was live meanwhile is in it', async () => {
    const { net, exchange, connected } = start()
    let answer: (candles: Array<Candle>) => void = () => {}
    net.answer('&300', () => new Promise((resolve) => (answer = resolve)))
    const { heard } = watch(exchange)
    await connected()
    net.socket.says(live(bar(1, 9), bar(0, 1)))
    expect(heard).toEqual([])
    // Newest first, as some exchanges do, and older than what we know.
    answer([bar(1, 5), bar(2), bar(3)])
    await until(() => heard.length > 0)
    expect(heard[0].whole).toBe(true)
    expect(minutesAgo(heard[0].candles)).toEqual([3, 2, 1, 0])
    expect(heard[0].candles[2].volume).toBe(9)

    net.socket.says(live(bar(0, 2)))
    expect(heard[1]).toEqual({ whole: false, candles: [bar(0, 2)] })

    // Somebody who comes later gets all of it.
    const { heard: later } = watch(exchange)
    await until(() => later.length > 0)
    expect(later[0].candles.at(-1)?.volume).toBe(2)
  })

  it('merge repeated minutes from history and the stream by volume, then recency', async () => {
    const { net, exchange, connected } = start()
    let answer: (candles: Array<Candle>) => void = () => {}
    net.answer('&300', () => new Promise((resolve) => (answer = resolve)))
    const { heard } = watch(exchange)
    await connected()
    net.socket.says(live(bar(1, 2), bar(0, 3)), live(bar(0, 3, 11)))
    answer([bar(2), bar(1, 5), bar(1, 4), bar(0, 3, 9)])
    await until(() => heard.length > 0)
    expect(heard[0].candles).toEqual([bar(2), bar(1, 5), bar(0, 3, 11)])
  })

  it('fill the hole that a lost connection left, in order', async () => {
    const { net, exchange, connected, again } = start()
    net.answer('/candles', bars(9, 5), bars(6, 0))
    const { heard } = watch(exchange)
    await connected()
    await until(() => heard.length > 0)
    net.socket.says(live(bar(5, 2)))
    net.socket.drops()
    await again()
    net.socket.says(live(bar(0, 3)))
    await until(() => heard.length > 2)
    expect(heard).toHaveLength(3)
    expect(heard[2].whole).toBe(false)
    expect(minutesAgo(heard[2].candles)).toEqual([5, 4, 3, 2, 1, 0])
    expect(heard[2].candles.at(-1)?.volume).toBe(3)
    // Not all of history again, only what was missed and a little more.
    expect(Number(net.asked[1].split('&')[1])).toBeWithin(6, 10)
  })

  it('do not ask again when nothing was missed', async () => {
    const { net, exchange, connected, again } = start()
    net.answer('&300', bars(3, 0))
    const { heard } = watch(exchange)
    await connected()
    await until(() => heard.length > 0)
    net.socket.drops()
    await again()
    net.socket.says(live(bar(0, 5)))
    expect(heard).toHaveLength(2)
    expect(net.asked).toHaveLength(1)
  })

  it('show what is live when history will not come yet', async () => {
    const { net, exchange, connected } = start()
    const { heard, states } = watch(exchange)
    await connected()
    net.socket.says(live(bar(0, 5)))
    await until(() => heard.length > 0)
    expect(heard[0]).toEqual({ whole: false, candles: [bar(0, 5)] })
    expect(states.at(-1)).not.toBe('refused')
  })

  it('end when the exchange has none', async () => {
    const { net, exchange } = start()
    net.answer('&300', new Response('{}', { status: 400 }))
    const { states } = watch(exchange)
    await until(() => states.includes('refused'))
    expect(states.at(-1)).toBe('refused')
  })

  it('have the quiet minutes in between, where history has them', async () => {
    const { net, exchange, connected } = start({ writesQuiet: true })
    net.answer('&300', bars(6, 4))
    const { heard } = watch(exchange)
    await connected()
    await until(() => heard.length > 0)
    net.socket.says(live({ ...bar(4, 3), close: 7 }))
    net.socket.says(live(bar(1)))
    expect(minutesAgo(heard[2].candles)).toEqual([3, 2, 1])
    expect(heard[2].candles[0]).toEqual({
      ts: now - 3 * MINUTE,
      open: 7,
      high: 7,
      low: 7,
      close: 7,
      volume: 0,
    })
  })

  it('leave them out on a market of which nobody writes them (Bitget)', async () => {
    const { net, exchange, connected } = start({
      writesQuiet: ({ id }) => id !== 'AUSD',
    })
    net.answer('&300', bars(6, 4))
    const { heard } = watch(exchange)
    await connected()
    await until(() => heard.length > 0)
    net.socket.says(live(bar(4, 3)), live(bar(1)))
    expect(minutesAgo(heard[2].candles)).toEqual([1])
  })

  it('count coins, not contracts', async () => {
    const { net, exchange } = start()
    net.answer('&300', bars(1, 0))
    const { heard } = watch(exchange, market('A', { contractSize: 0.01 }))
    await until(() => heard.length > 0)
    expect(heard[0].candles[0].volume).toBe(0.01)
  })

  it('come in as many pages as it takes, up to a moment', async () => {
    const { net, exchange } = start({ candlesPerAsk: 2 })
    net
      .answer(`&2&before=${now}`, bars(2, 0))
      .answer(`&2&before=${now - 2 * MINUTE}`, [bar(4), bar(3)])
      .answer(`&2&before=${now - 4 * MINUTE}`, [bar(6), bar(5)])
    const all = await exchange.candles(market('A'), '1m', {
      limit: 5,
      before: now,
    })
    expect(minutesAgo(all)).toEqual([5, 4, 3, 2, 1])
  })

  it('come in pages of another size for the past (Bitget)', async () => {
    const { net, exchange } = start({
      candlesPerAsk: (every, before) =>
        before === null && every === '1m' ? 3 : 2,
    })
    net
      // The clock over there may be ahead, so this one begins a minute later.
      .answer(`&2&before=${now - MINUTE}`, bars(3, 2))
      .answer(`&2&before=${now - 3 * MINUTE}`, bars(5, 4))
      .answer('&3', bars(2, 0))
    // The test can start one minute after the fixtures above were dated.
    setSystemTime(now)
    try {
      const all = await exchange.candles(market('A'), '1m', { limit: 6 })
      expect(minutesAgo(all)).toEqual([5, 4, 3, 2, 1, 0])
      expect(net.asked).toHaveLength(3)
    } finally {
      setSystemTime()
    }
  })

  it('are made of shorter ones where a market has none (Bitget)', async () => {
    const { net, exchange } = start({
      timeframes: { '1m': '1', '5m': '5' },
      foldsOf: ({ id }) => (id === 'AUSD' ? { '5m': '1m' } : undefined),
    })
    net.answer('/candles?', [])
    await exchange.candles(market('A'), '5m', { limit: 2 })
    await exchange.candles(market('B'), '5m', { limit: 2 })
    const [first, second] = net.asked.map((url) => url.split('?')[1])
    expect(first).toBe('AUSD&15')
    expect(second).toBe('BUSD&2')
  })

  it('round folded volume to 14 significant digits for whole and fractional amounts', () => {
    const part = (volume: number, minute: number) => ({
      ...bar(0, volume),
      ts: minute * MINUTE,
    })
    for (const [a, b] of [
      [0.1, 0.2],
      [999_999.99999999, 0],
      [1_000_000.00000001, 0],
      [1e-12, 2e-12],
      [99_999_999_999_998, 1],
      [99_999_999_999_999, 8],
    ]) {
      const [folded] = foldCandles([part(a, 0), part(b, 1)], '5m')
      expect(folded.volume).toBe(Number((a + b).toPrecision(14)))
    }
  })

  it('begin when the days of the exchange do (Bitget)', () => {
    const HOUR = 60 * MINUTE
    const at = (day: number, hour: number) => Date.UTC(2026, 11, day, hour)
    // 28 December 2026 is a Monday.
    const cases: Array<[Timeframe, number, number, number]> = [
      ['1d', at(28, 15), at(28, 0), at(27, 16)],
      ['1d', at(28, 16), at(28, 0), at(28, 16)],
      ['1w', at(28, 15), at(28, 0), at(27, 16)],
      ['1w', at(27, 17), at(21, 0), at(27, 16)],
      ['4h', at(28, 15), at(28, 12), at(28, 12)],
      // Months are not all as long, and December's begins on 30 November there.
      ['1M', at(28, 15), at(1, 0), at(0, 16)],
      ['1M', at(31, 17), at(1, 0), at(31, 16)],
    ]
    for (const [every, ts, plainly, theirs] of cases) {
      expect(startOf(ts, every)).toBe(plainly)
      expect(startOf(ts, every, 16 * HOUR)).toBe(theirs)
    }
    const hours = [14, 15, 16, 17].map((hour) => ({
      ...bar(0),
      ts: at(28, hour),
    }))
    // The first day is not all here, so it is no day.
    expect(foldCandles(hours, '1d', 16 * HOUR)).toMatchObject([
      { ts: at(28, 16), volume: 2 },
    ])
  })

  it('end at the first one there is', async () => {
    const { net, exchange } = start({ candlesPerAsk: 2 })
    net.answer('&2', bars(1, 0)).answer(`&before=${now - MINUTE}`, [])
    const all = await exchange.candles(market('A'), '1m', { limit: 4 })
    expect(all).toHaveLength(2)
    await expect(exchange.candles(market('A'), '3d')).rejects.toThrow(
      'no 3d candles',
    )
  })
})

describe('a ticker', () => {
  it('works out the change from what the price was a day ago', async () => {
    const { net, exchange, connected } = start()
    const heard: Array<number | null> = []
    exchange.watchTicker(market('A'), (one) => heard.push(one.change24h))
    await connected()
    net.socket.says({ on: 'ticker:AUSD', ticker: { last: 10 } })
    net.socket.says({ on: 'ticker:AUSD', ticker: { dayAgo: 8 } })
    net.socket.says({ on: 'ticker:AUSD', ticker: { last: 6 } })
    expect(heard).toEqual([null, 25, -25])
  })

  it('keeps an independent snapshot of each partial price in coins', async () => {
    const { net, exchange, connected } = start()
    const heard: Array<Ticker> = []
    exchange.watchTicker(market('A', { contractSize: 0.1 }), (ticker) =>
      heard.push(ticker),
    )
    await connected()
    const on = 'ticker:AUSD'
    net.socket.says(
      {
        on,
        ticker: { ts: 1, last: 10, openInterest: 5, volume24h: 7, dayAgo: 8 },
      },
      { on, ticker: { ts: 2, last: 8, openInterest: null } },
    )
    expect(heard[0]).toMatchObject({
      ts: 1,
      last: 10,
      openInterest: 0.5,
      volume24h: 0.7,
      change24h: 25,
    })
    expect(heard[1]).toMatchObject({
      ts: 2,
      last: 8,
      openInterest: null,
      volume24h: 0.7,
      change24h: 0,
    })
    expect(heard[0]).not.toHaveProperty('dayAgo')
  })

  it('is put together from what changed (OKX, ByBit futures)', async () => {
    const { net, exchange, connected } = start()
    const heard: Array<Ticker> = []
    exchange.watchTicker(market('A', { contractSize: 10 }), (ticker) =>
      heard.push(ticker),
    )
    await connected()
    net.socket.says({ on: 'ticker:AUSD', ticker: { bid: 9, volume24h: 7 } })
    expect(heard).toEqual([])
    net.socket.says({ on: 'ticker:AUSD', ticker: { last: 10 } })
    net.socket.says({ on: 'ticker:AUSD', ticker: { ask: 11 } })
    expect(heard[1]).toMatchObject({
      last: 10,
      bid: 9,
      ask: 11,
      volume24h: 70,
      high24h: null,
    })
  })

  it('is asked for while the stream is silent, and never after it spoke', async () => {
    let answer: (said: object) => void = () => {}
    const { net, exchange, connected } = start({
      watchTicker: (of) => ({
        topics: [topic(`ticker:${of.id}`)],
        first: { to: '/first', read: (said) => said },
      }),
    })
    net.answer('/first', { last: 1 })
    const heard: Array<number> = []
    exchange.watchTicker(market('A'), ({ last }) => heard.push(last))
    await until(() => heard.length > 0)
    expect(heard).toEqual([1])

    net.answer('/first', () => new Promise((resolve) => (answer = resolve)))
    const other: Array<number> = []
    exchange.watchTicker(market('B'), ({ last }) => other.push(last))
    await connected()
    await wait(20)
    net.socket.says({ on: 'ticker:BUSD', ticker: { last: 3 } })
    answer({ last: 2 })
    await wait(5)
    expect(other).toEqual([3])
  })

  it('gets the rest from a late answer when the stream said only a part', async () => {
    let answer: (said: object) => void = () => {}
    const { net, exchange, connected } = start({
      watchTicker: (of) => ({
        topics: [topic(`ticker:${of.id}`)],
        first: { to: '/first', read: (said) => said },
      }),
    })
    net.answer('/first', () => new Promise((resolve) => (answer = resolve)))
    const heard: Array<object> = []
    exchange.watchTicker(market('A'), ({ last, bid }) =>
      heard.push({ last, bid }),
    )
    await connected()
    await wait(20)
    net.socket.says({ on: 'ticker:AUSD', ticker: { bid: 9 } })
    answer({ last: 10, bid: 8 })
    await until(() => heard.length > 0)
    expect(heard).toEqual([{ last: 10, bid: 9 }])
  })

  it('leaves out a bid from before that is above the ask of now', async () => {
    let answer: (said: object) => void = () => {}
    const { net, exchange, connected } = start({
      watchTicker: (of) => ({
        topics: [topic(`ticker:${of.id}`)],
        first: { to: '/first', read: (said) => said },
      }),
    })
    net.answer('/first', () => new Promise((resolve) => (answer = resolve)))
    const heard: Array<object> = []
    exchange.watchTicker(market('A'), ({ last, bid, ask }) =>
      heard.push({ last, bid, ask }),
    )
    await connected()
    await wait(20)
    net.socket.says({ on: 'ticker:AUSD', ticker: { ask: 9 } })
    answer({ last: 10, bid: 10, ask: 11 })
    await until(() => heard.length > 0)
    net.socket.says(
      { on: 'ticker:AUSD', ticker: { bid: 8 } },
      { on: 'ticker:AUSD', ticker: { ask: 7 } },
      { on: 'ticker:AUSD', ticker: { ask: 7, bid: 6 } },
    )
    expect(heard).toEqual([
      { last: 10, bid: null, ask: 9 },
      { last: 10, bid: 8, ask: 9 },
      { last: 10, bid: null, ask: 7 },
      { last: 10, bid: 6, ask: 7 },
    ])
  })
})

describe('trades', () => {
  const trade = (id: string, ts: number): Trade => ({
    id,
    price: 1,
    size: 2,
    side: 'buy',
    ts,
  })

  it('keep the newest 100 for replay and remember 500 numbers across batches', () => {
    const kept = keepTrades(market('A'))
    const all = Array.from({ length: 2051 }, (_, i) => trade(String(i), i))
    kept.add(all.slice(0, 200))
    const first = kept.now()
    for (let i = 200; i < all.length; i++) kept.add([all[i]])
    expect(first).toEqual(all.slice(100, 200))
    expect(kept.now()).toEqual(all.slice(-100))
    expect(kept.add(all.slice(-501))).toEqual([all.at(-501)!])
    expect(kept.add(all.slice(-499))).toEqual([])
    expect(kept.now()).toEqual([...all.slice(-99), all.at(-501)!])
  })

  it('sort mixed timestamps without changing the source or the order of equal times', () => {
    const input = [trade('d', 3), trade('b', 2), trade('c', 3), trade('a', 1)]
    const read = readTrades(input, market('A', { contractSize: 0.1 }))
    expect(read.map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd'])
    expect(read[0].size).toBe(0.2)
    expect(input.map(({ id }) => id)).toEqual(['d', 'b', 'c', 'a'])
    expect(input[0].size).toBe(2)
  })

  it('come once, in order, also when an exchange repeats them', async () => {
    const { net, exchange, connected, again } = start()
    const heard: Array<Array<string>> = []
    const hear = (trades: Array<Trade>) => heard.push(trades.map((t) => t.id))
    exchange.watchTrades(market('A'), hear)
    await connected()
    const says = (...trades: Array<Trade>) =>
      net.socket.says({ on: 'trades:AUSD', trades })
    says(trade('b', 2), trade('a', 1))
    net.socket.drops()
    await again()
    says(trade('b', 2), trade('c', 3))
    says(trade('c', 3))
    expect(heard).toEqual([['a', 'b'], ['c']])
    heard.length = 0
    exchange.watchTrades(market('A'), hear)
    // And not before they know how to stop it.
    expect(heard).toEqual([])
    await until(() => heard.length > 0)
    expect(heard).toEqual([['a', 'b', 'c']])
  })
})

describe('trades of one moment', () => {
  const trade = (id: string, ts: number): Trade => ({
    id,
    price: 1,
    size: 2,
    side: 'buy',
    ts,
  })
  const ids = (trades: Array<Trade>) =>
    readTrades(trades, market('A')).map(({ id }) => id)

  it('stay in the order they happened in, whichever way they came', () => {
    const [a, b, c, d] = [
      trade('a', 1),
      trade('b', 2),
      trade('c', 2),
      trade('d', 3),
    ]
    expect(ids([d, c, b, a])).toEqual(['a', 'b', 'c', 'd'])
    expect(ids([a, b, c, d])).toEqual(['a', 'b', 'c', 'd'])
    // Of one moment only nobody can say, so they stay as they came.
    expect(ids([b, c])).toEqual(['b', 'c'])
  })
})

describe('a book', () => {
  const whole = (seq: number): BookNews => ({
    whole: true,
    bids: [[10, seq]],
    asks: [[11, 1]],
    seq,
  })
  const next = (from: number, seq = from): BookNews => ({
    bids: [[10, seq]],
    asks: [],
    from,
    seq,
  })
  const watch = (exchange: Exchange) => {
    const heard: Array<Book> = []
    exchange.watchBook(market('A', { contractSize: 0.1 }), (book) =>
      heard.push(book),
    )
    return heard
  }
  const says = (net: FakeNet, ...books: Array<BookNews>) =>
    net.socket.says(...books.map((book) => ({ on: 'book:AUSD', book })))

  it('is joined again when a message is missing, and stays on screen', async () => {
    const { net, exchange, connected } = start()
    const heard = watch(exchange)
    await connected()
    says(net, whole(100), next(101), next(103))
    expect(heard).toHaveLength(2)
    expect(heard[1].bids).toEqual([[10, 10.1]])
    await until(() => net.socket.asked.length === 3)
    expect(net.socket.asked).toEqual(['+book:AUSD', '-book:AUSD', '+book:AUSD'])
    says(net, whole(200))
    expect(heard).toHaveLength(3)
  })

  it('accepts a fresh connection while a second repair is still waiting', async () => {
    const { net, exchange, connected, again } = start()
    const heard = watch(exchange)
    await connected()
    says(net, whole(10), next(12))
    await until(() => net.socket.asked.length === 3)
    says(net, whole(20), next(22))
    net.socket.drops()
    // A second market brings the reconnect forward, ahead of the repair timer.
    exchange.watchBook(market('B'), () => {})
    await again()
    says(net, whole(30))
    expect(heard.map((book) => book.bids[0][1])).toEqual([1, 2, 3])
  })

  it('is whole again for somebody who comes back in the same moment', async () => {
    const { net, exchange, connected } = start()
    const stop = exchange.watchBook(market('A'), () => {})
    await connected()
    says(net, whole(100), next(101))
    stop()
    const heard = watch(exchange)
    // A change of the book that nobody has any more.
    says(net, next(102))
    expect(heard).toEqual([])
    await until(() => net.socket.asked.length === 3)
    expect(net.socket.asked).toEqual(['+book:AUSD', '-book:AUSD', '+book:AUSD'])
    says(net, whole(200), next(201))
    expect(heard).toHaveLength(2)
  })

  it('is asked for once the stream speaks, and joined to it (Binance)', async () => {
    const { net, exchange, connected, again } = start({
      watchBook: (of) => ({
        topics: [topic(`book:${of.id}`)],
        whole: { to: '/whole', read: (answer) => answer },
      }),
    })
    let answer: (book: BookNews) => void = () => {}
    net.answer('/whole', () => new Promise((resolve) => (answer = resolve)))
    const heard = watch(exchange)
    await connected()
    expect(net.asked).toHaveLength(0)
    says(net, next(90, 99), next(100, 105), next(106))
    await until(() => net.asked.length === 1)
    says(net, next(107, 109))
    answer(whole(102))
    await until(() => heard.length > 0)
    expect(heard).toHaveLength(1)
    expect(heard[0].bids[0][1]).toBeCloseTo(10.9)

    // A hole: the book is asked for again, the stream goes on.
    says(net, next(120))
    await until(() => net.asked.length === 2)
    says(net, next(121))
    answer(whole(120))
    await until(() => heard.length > 1)
    expect(heard[1].bids[0][1]).toBeCloseTo(12.1)
    expect(net.socket.asked).toEqual(['+book:AUSD'])

    // A new connection starts from nothing.
    net.socket.drops()
    await again()
    says(net, next(300))
    await until(() => net.asked.length === 3)
    answer(whole(300))
    await until(() => heard.length > 2)
    expect(heard[2].bids[0][1]).toBeCloseTo(30)
  })

  it('asks again when the answer is older than the stream', async () => {
    const { net, exchange, connected } = start({
      watchBook: (of) => ({
        topics: [topic(`book:${of.id}`)],
        whole: { to: '/whole', read: (answer) => answer },
      }),
    })
    net.answer('/whole', whole(5), whole(50))
    const heard = watch(exchange)
    await connected()
    says(net, next(20))
    await until(() => heard.length > 0)
    expect(net.asked).toHaveLength(2)
    expect(heard[0].bids).toEqual([[10, 5]])
  })

  it('asks again before showing a snapshot whose checksum failed', async () => {
    const { net, exchange, connected } = start({
      watchBook: (of) => ({
        topics: [topic(`book:${of.id}`)],
        whole: { to: '/whole', read: (answer) => answer },
        checksum: ({ bids }) => bids[0][1],
      }),
    })
    net.answer(
      '/whole',
      { ...whole(20), checksum: 999 },
      { ...whole(50), checksum: 50 },
    )
    const heard = watch(exchange)
    await connected()
    says(net, next(21))
    await until(() => heard.length > 0)
    expect(net.asked).toHaveLength(2)
    expect(heard.map((book) => book.bids[0][1])).toEqual([5])
  })
})
