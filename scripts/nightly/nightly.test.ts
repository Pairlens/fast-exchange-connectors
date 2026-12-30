// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * The nightly run looks at every exchange, and it sees what it is there to see:
 * a check that can only pass would be worth nothing.
 */
import { describe, expect, it } from 'bun:test'
import { EVERY } from '../../src/__tests__/every-exchange'
import { ExchangeError } from '../../src/index'
import { look } from './look'
import { report, short } from './report'
import { NOT_LOOKED_AT, ROWS } from './rows'
import type { Candle, Exchange, Market, Trade } from '../../src/index'
import type { Looked, Patience } from './look'

const BTC: Market = {
  id: 'BTCUSD',
  kind: 'spot',
  base: 'BTC',
  quote: 'USD',
  open: true,
  price: { step: '0.1' },
  size: { step: '0.001' },
  contractSize: 1,
}
const MINUTE = 60_000
const minute = () => Math.floor(Date.now() / MINUTE) * MINUTE
const bar = (ago: number, volume = 1): Candle => ({
  ts: minute() - ago * MINUTE,
  open: 10,
  high: 11,
  low: 9,
  close: 10,
  volume,
})
const bars = (volume?: number) =>
  Array.from({ length: 100 }, (_, i) => bar(99 - i, volume))
const trade = (ago = 0): Trade => ({
  id: '1',
  price: 10,
  size: 1,
  side: 'buy',
  ts: Date.now() - ago,
})
const ticker = { last: 10, bid: 9, ask: 11 } as Awaited<
  ReturnType<Exchange['ticker']>
>
const book = { bids: [[9, 1]], asks: [[11, 1]], ts: 1 } as const
const later = (tell: () => void) => {
  const timer = setTimeout(tell, 1)
  return () => clearTimeout(timer)
}

/** An exchange where everything is as it should be, but for what is given. */
const working = (more: Partial<Exchange> = {}): Exchange => {
  const asked = {
    markets: async () => [BTC],
    market: async () => BTC,
    candles: async (_: unknown, __: unknown, range?: { limit?: number }) =>
      bars().slice(-(range?.limit ?? 100)),
    ticker: async () => ticker,
    book: async () => book,
    trades: async () => [trade()],
    watchBook: (_, hear) => later(() => hear(book)),
    watchTicker: (_, hear) => later(() => hear(ticker)),
    watchTrades: (_, hear) => later(() => hear([trade()])),
    watchCandles: (_, __, hear) =>
      later(() => {
        hear({ whole: true, candles: bars() })
        hear({ whole: false, candles: [bar(0, 2)] })
      }),
    close: () => {},
  } satisfies Partial<Exchange>
  const all = { ...asked, ...more }
  const has = Object.fromEntries(Object.keys(all).map((name) => [name, true]))
  return { ...all, has } as unknown as Exchange
}

const QUICK: Patience = {
  watchMs: 60,
  leastMs: 0,
  behindMs: 30,
  backMs: 30,
  awayMs: [0, 1, 0, 1],
}

/** Two seconds before a minute is over nobody can say that a candle is open. */
const isLate = () => Date.now() % MINUTE > MINUTE - 3_000

/** What is not right about it. */
async function odd(more: Partial<Exchange>, sharesItsTurns?: true) {
  if (isLate()) await Bun.sleep(3_000)
  const { found } = await look(
    {
      name: 'pretend',
      id: 'pretend',
      market: { base: 'BTC', quote: 'USD' },
      open: () => working(more),
      ...(sharesItsTurns ? { sharesItsTurns } : {}),
    },
    QUICK,
  )
  expect(found.length).toBeGreaterThan(8)
  return found
    .filter(({ is }) => is !== 'right')
    .map(({ is, check, why }) => `${is}, ${check}: ${why}`)
}

describe('the nightly run', () => {
  it('looks at every exchange, or says why not', () => {
    const seen = new Set(ROWS.map(({ id }) => id))
    const left = Object.keys(NOT_LOOKED_AT)
    expect(EVERY.map(({ file }) => file.id).sort()).toEqual(
      [...seen, ...left].sort(),
    )
    const names = ROWS.map(({ name }) => name)
    expect(names).toEqual([...new Set(names)])
  })

  it('has nothing to say about one that works', async () => {
    expect(await odd({})).toEqual([])
  })

  it('sees a book that stays empty, and one that is wrong', async () => {
    const silent = await odd({ watchBook: () => () => {} })
    expect(silent).toHaveLength(2)
    expect(silent[0]).toMatch(/^wrong, watch book: nothing came/)
    expect(silent[1]).toMatch(/^wrong, come back: the 1. time .* no book/)
    const crossed = { ...book, asks: [[9, 1]] as const }
    expect(await odd({ book: async () => crossed })).toEqual([
      'wrong, book: somebody pays 9 and somebody sells at 9',
    ])
  })

  it('sees one that does not come back, though it came once', async () => {
    let times = 0
    const once = await odd({
      watchTicker: (_, hear) =>
        times++ < 2 ? later(() => hear(ticker)) : () => {},
    })
    expect(once).toHaveLength(1)
    expect(once[0]).toMatch(/^wrong, come back: the 2. time .* no ticker/)
  })

  it('tells a quiet market from a stream that keeps something back', async () => {
    const silent: Partial<Exchange> = {
      watchTrades: () => () => {},
      watchCandles: (_, __, hear) =>
        later(() => hear({ whole: true, candles: bars(0) })),
    }
    const quiet = {
      ...silent,
      candles: async () => bars(0),
      trades: async () => [trade(MINUTE)],
    }
    expect(await odd(quiet)).toEqual([
      'quiet, watch trades: nobody traded meanwhile',
      'quiet, watch candles: nobody traded meanwhile',
    ])
    const kept = await odd({
      ...silent,
      trades: async () => [trade(-1_990)],
      candles: async () => bars(5),
    })
    expect(kept).toHaveLength(2)
    expect(kept[0]).toMatch(/^wrong, watch trades: somebody traded at/)
    expect(kept[1]).toMatch(/^wrong, watch candles: the exchange has a candle/)
  })

  it('knows nothing about one that had no time, and does not say it does', async () => {
    const noTime = {
      ticker: async () => {
        throw new ExchangeError('busy', 'pretend', 'Too often', {
          retryAfterMs: 1,
        })
      },
    }
    expect(await odd(noTime, true)).toEqual([
      'quiet, ticker: it had no time for this address',
    ])
    expect(await odd(noTime)).toEqual(['wrong, ticker: Too often'])
  })
})

describe('its report', () => {
  const fine: Looked = { name: 'okx', found: [{ check: 'book', is: 'right' }] }
  const bad: Looked = {
    name: 'gate',
    found: [{ check: 'watch book', is: 'wrong', why: 'nothing came' }],
  }

  it('says what is wrong and where', () => {
    expect(report([fine])).toMatchObject({ ok: true, wrong: [] })
    const { ok, title, wrong, text } = report([fine, bad])
    expect(ok).toBe(false)
    expect(title).toBe('1 check of 2 failed')
    expect(wrong).toEqual(['gate, watch book: nothing came'])
    expect(text).toContain('| gate |  |  | 1 |')
    expect(text).toContain('bybit: it turns away American addresses')
  })

  it('is not fine because nothing was looked at', () => {
    expect(report([]).ok).toBe(false)
    expect(report([{ name: 'okx', found: [] }]).wrong).toEqual([
      'okx: nothing was looked at',
    ])
  })

  it('fits on a phone', () => {
    const lines = Array.from({ length: 9 }, () => 'x'.repeat(200))
    const told = short(lines).split('\n')
    expect(told).toHaveLength(7)
    expect(told[0]).toHaveLength(140)
    expect(told[6]).toBe('and 3 more')
  })
})
