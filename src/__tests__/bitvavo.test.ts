// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** Messages of Bitvavo, recorded on 30 December 2026. */
import { afterEach, describe, expect, it } from 'bun:test'
import { createExchange } from '../core/exchange'
import { bitvavo } from '../exchanges/bitvavo'
import books from './frames/bitvavo-book.json'
import reads from './frames/bitvavo-reads.json'
import streams from './frames/bitvavo-streams.json'
import { FakeNet, until, wait } from './pretend'
import type { Exchange } from '../core/exchange'
import type { Book, CandleNews, Ticker, Trade } from '../types'

let open: Exchange | null = null
afterEach(() => open?.close())

const BTC = { base: 'BTC', quote: 'EUR' }
const FUN = { base: 'FUN', quote: 'EUR' }
const HOST = 'https://api.bitvavo.com/v2'
const [minute] = streams.candle.candle

function start() {
  const net = new FakeNet()
    .answer('/markets', reads.markets)
    .answer('/ticker/24h?market=NOPE-EUR', () => no(reads.unknown))
    .answer('/ticker/24h?', reads.ticker)
    .answer('/ticker/24h', reads.tickers)
    .answer('interval=1d', reads.days)
    .answer('interval=1m', [[Number(minute[0]) - 60_000, ...minute.slice(1)]])
    .answer('/candles', reads.candles)
    .answer('/trades', reads.trades)
    .answer('/FUN-EUR/book', books.whole)
    .answer('/BTC-EUR/book', reads.book)
  const exchange = createExchange(bitvavo, { network: net.network })
  open = exchange
  const asked = () =>
    net.sockets.flatMap(({ sent }) =>
      sent
        .map((frame) => JSON.parse(frame))
        .filter(({ action }) => action !== 'getTime')
        .map(({ action, channels }) => [action, ...channels]),
    )
  return { net, exchange, asked }
}
const no = (answer: object, status = 400) =>
  new Response(JSON.stringify(answer), { status })

describe('Bitvavo', () => {
  it('lists its pairs with their rules', async () => {
    const { net, exchange } = start()
    const all = await exchange.markets()
    expect(net.asked).toEqual([`${HOST}/markets`])
    const of = (id: string) => all.find((each) => each.id === id)
    expect(of('BTC-EUR')).toEqual({
      id: 'BTC-EUR',
      kind: 'spot',
      base: 'BTC',
      quote: 'EUR',
      open: true,
      price: { step: '1' },
      size: { step: '0.00000001', max: '22383.02874217', minWorth: '5' },
      contractSize: 1,
    })
    expect(of('PEPE-EUR')).toMatchObject({
      price: { step: '0.0000000001' },
      size: { step: '1' },
    })
    expect(of('BTC-USDC')).toMatchObject({ base: 'BTC', quote: 'USDC' })
    // Listed, and closed for now.
    expect(of('PNUT-EUR')).toMatchObject({ open: false })
  })

  it('has candles, and makes weeks and months of days', async () => {
    const { net, exchange } = start()
    const candles = await exchange.candles(BTC, '1h', { limit: 4 })
    const [ts, first, high, low, close, volume] = reads.candles[0]
    expect(candles.at(-1)).toEqual({
      ts,
      open: Number(first),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      volume: Number(volume),
    } as (typeof candles)[number])
    const before = Date.UTC(2026, 11, 30, 4)
    await exchange.candles(BTC, '1h', { limit: 4, before })
    const weeks = await exchange.candles(BTC, '1w', { limit: 2 })
    expect(weeks.map((week) => new Date(week.ts).toISOString())).toEqual([
      '2026-12-21T00:00:00.000Z',
      '2026-12-28T00:00:00.000Z',
    ])
    const [month] = await exchange.candles(BTC, '1M', { limit: 1 })
    expect(month).toMatchObject({
      ts: Date.UTC(2026, 11, 1),
      open: Number(reads.days.at(-1)?.[1]),
      close: Number(reads.days[0][4]),
    })
    expect(net.asked.filter((url) => url.includes('/candles'))).toEqual([
      `${HOST}/BTC-EUR/candles?interval=1h&limit=4`,
      `${HOST}/BTC-EUR/candles?interval=1h&limit=4&end=${before}`,
      `${HOST}/BTC-EUR/candles?interval=1d&limit=21`,
      `${HOST}/BTC-EUR/candles?interval=1d&limit=60`,
      `${HOST}/BTC-EUR/candles?interval=1d&limit=30&end=${Date.UTC(2026, 11, 1)}`,
    ])
  })

  it('has prices, trades and a book', async () => {
    const { exchange } = start()
    const { ticker: raw } = reads
    expect(await exchange.ticker(BTC)).toMatchObject({
      last: Number(raw.last),
      bid: Number(raw.bid),
      ask: Number(raw.ask),
      high24h: Number(raw.high),
      low24h: Number(raw.low),
      volume24h: Number(raw.volume),
      quoteVolume24h: Number(raw.volumeQuote),
      change24h: expect.closeTo(
        ((Number(raw.last) - Number(raw.open)) / Number(raw.open)) * 100,
        8,
      ),
    })
    const tickers = await exchange.tickers()
    expect(tickers.size).toBe(reads.tickers.length)
    // Nothing was traded there for a day.
    expect(tickers.get('PNUT-EUR')).toMatchObject({
      last: 0.006466,
      high24h: null,
      change24h: null,
      volume24h: 0,
    })
    const [last] = reads.trades
    expect((await exchange.trades(BTC)).at(-1)).toEqual({
      id: last.id,
      price: Number(last.price),
      size: Number(last.amount),
      side: last.side as Trade['side'],
      ts: last.timestamp,
    })
    const { bids, asks, ts } = await exchange.book(BTC)
    expect(bids[0]).toEqual(reads.book.bids[0].map(Number) as never)
    expect(asks[0]).toEqual(reads.book.asks[0].map(Number) as never)
    // It says when in nanoseconds.
    expect(ts).toBe(Math.floor(reads.book.timestamp / 1e6))
    await expect(
      exchange.ticker({ base: 'NOPE', quote: 'EUR' }),
    ).rejects.toMatchObject({ kind: 'unlisted' })
  })

  it('asks for each thing by itself, on one connection', async () => {
    const { net, exchange, asked } = start()
    await exchange.markets()
    const tickers: Array<Ticker> = []
    const trades: Array<Trade> = []
    const candles: Array<CandleNews> = []
    const stop = exchange.watchTicker(BTC, (news) => tickers.push(news))
    exchange.watchTrades(BTC, (news) => trades.push(...news))
    exchange.watchCandles(BTC, '1m', (news) => candles.push(news))
    await until(() => asked().length > 3 && candles.length > 0)
    const markets = ['BTC-EUR']
    expect(asked()).toEqual([
      ['subscribe', { name: 'ticker24h', markets }],
      ['subscribe', { name: 'ticker', markets }],
      ['subscribe', { name: 'trades', markets }],
      ['subscribe', { name: 'candles', markets, interval: ['1m'] }],
    ])
    expect(net.sockets).toHaveLength(1)
    expect(net.socket.url).toBe('wss://ws.bitvavo.com/v2/')

    // The prices of now are asked for, and then told as they change.
    await until(() => tickers.length > 0)
    expect(tickers.at(-1)).toMatchObject({ last: Number(reads.ticker.last) })
    net.socket.says(streams.subscribed, streams.ticker, streams.tickerSides)
    const now = {
      last: Number(streams.ticker.lastPrice),
      ask: Number(streams.tickerSides.bestAsk),
      bid: Number(reads.ticker.bid),
    }
    expect(tickers.at(-1)).toMatchObject(now)
    // Once a second comes the day so far, with prices that are older than that.
    const [day] = streams.ticker24h.data
    net.socket.says({
      ...streams.ticker24h,
      data: [{ ...day, last: '1', bid: '99999', ask: '1' }],
    })
    expect(tickers.at(-1)).toMatchObject({ ...now, high24h: Number(day.high) })
    // One side changes without repeating the last trade or the other side.
    const previous = tickers.at(-1)!
    net.socket.says({ event: 'ticker', market: markets[0], bestBid: '45200.1' })
    expect(tickers.at(-1)).toMatchObject({ ...now, bid: 45200.1 })
    expect(previous.bid).toBe(now.bid)
    net.socket.says(streams.trade, streams.candle)
    expect(trades.at(-1)).toMatchObject({
      id: streams.trade.id,
      side: 'buy',
      size: Number(streams.trade.amount),
    })
    await wait(5)
    expect(candles.at(-1)?.candles.at(-1)).toMatchObject({
      ts: minute[0],
      close: Number(minute[4]),
    })
    stop()
    await until(() => asked().length > 5)
    expect(asked().slice(4)).toEqual([
      ['unsubscribe', { name: 'ticker24h', markets }],
      ['unsubscribe', { name: 'ticker', markets }],
    ])
  })

  it('keeps a book that is the one Bitvavo has in the end', async () => {
    const { net, exchange, asked } = start()
    const seen: Array<Book> = []
    exchange.watchBook(FUN, (book) => seen.push(book))
    await until(() => asked().length > 0)
    net.socket.says(...books.changes.slice(0, 3))
    await until(() => seen.length > 0)
    net.socket.says(...books.changes.slice(3))
    const { bids, asks } = seen.at(-1)!
    const top = (side: Array<Array<string>>) =>
      side.slice(0, 20).map((each) => each.map(Number))
    expect(bids.slice(0, 20)).toEqual(top(books.last.bids) as never)
    expect(asks.slice(0, 20)).toEqual(top(books.last.asks) as never)
    expect(net.asked.filter((url) => url.includes('/book'))).toEqual([
      `${HOST}/FUN-EUR/book?depth=1000`,
    ])
  })

  it('begins a book anew that has a hole in it', async () => {
    const { net, exchange, asked } = start()
    const seen: Array<Book> = []
    exchange.watchBook(FUN, (book) => seen.push(book))
    await until(() => asked().length > 0)
    net.socket.says(books.changes[0])
    await until(() => seen.length > 0)
    const booksAsked = () => net.asked.filter((url) => url.includes('/book'))
    net.socket.says(books.changes[1], books.changes[4])
    await until(() => booksAsked().length > 1)
    expect(booksAsked()).toHaveLength(2)
  })

  it('connects again when the count of the changes starts over', async () => {
    const { net, exchange, asked } = start()
    exchange.watchBook(FUN, () => {})
    await until(() => asked().length > 0)
    net.socket.says(books.changes[0], { ...books.changes[1], nonce: 12 })
    await until(() => net.sockets.length > 1)
    expect(net.sockets).toHaveLength(2)
  })

  it('knows which pair was refused, and lets the others be', async () => {
    const { net, exchange, asked } = start()
    const states: Record<string, unknown> = {}
    // Somebody asks before the list is here.
    const NOPE = { base: 'NOPE', quote: 'EUR' }
    net.answer('/markets', () => wait(60).then(() => reads.markets))
    for (const [name, which] of Object.entries({ BTC, NOPE })) {
      exchange.watchTrades(
        which,
        () => {},
        (state) => (states[name] = state),
      )
    }
    await until(() => asked().length > 1)
    net.socket.says(streams.unlisted)
    await wait(5)
    expect(states.NOPE).toMatchObject({
      is: 'refused',
      error: { said: streams.unlisted.error + ' (205)' },
    })
    expect(states.BTC).not.toMatchObject({ is: 'refused' })
  })

  it('has nowhere to practise', () => {
    const { net } = start()
    expect(() =>
      createExchange(bitvavo, { network: net.network, paper: true }),
    ).toThrow('Bitvavo')
  })
})
