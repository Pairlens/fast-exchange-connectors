// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** An app that places no orders carries none of the code for them. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createExchange, createMarketReader } from '../index'
import { FakeNet, market, pretend } from './pretend'
import { isExchangeError } from '../errors'
import { EVERY } from './every-exchange'
import type { ExchangeFile, PriceFile } from '../format'

// The same suite runs on the source and on the JavaScript installed by npm.
const src = join(import.meta.dir, '..')
const core = /core\/exchange\.[jt]s$/

/** What an account needs, and nobody else. */
const FOR_ACCOUNTS =
  /core\/(account|connect|hmac|later|names|order|order-keeper)\.[jt]s$|@noble\//

const names = EVERY.map(({ file }) => ({
  id: file.id,
  name: file.id.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()),
}))

let folder = ''
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'prices-only-'))
})
afterAll(() => rm(folder, { recursive: true }))

/** The files that end up in the bundle of a page with this one exchange. */
async function carried(
  id: string,
  name: string,
  factory = 'createExchange',
): Promise<Array<string>> {
  const page = join(folder, `${name}.ts`)
  await writeFile(
    page,
    `import { ${factory} } from ${JSON.stringify(join(src, 'index'))}
     import { ${name} } from ${JSON.stringify(join(src, 'exchanges', id))}
     globalThis.exchange = ${factory}(${name})`,
  )
  const { metafile } = await Bun.build({
    entrypoints: [page],
    target: 'browser',
    minify: true,
    metafile: true,
  })
  return Object.values(metafile!.outputs).flatMap(({ inputs }) =>
    Object.entries(inputs)
      .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
      .map(([path]) => path),
  )
}

describe('Prices without orders', () => {
  it.each(names)('are to be had at $id', async ({ id, name }) => {
    const all: Record<string, unknown> = await import(`../exchanges/${id}`)
    const whole = all[name] as ExchangeFile
    const prices = all[`${name}Prices`] as PriceFile
    expect(Object.keys(all).sort()).toContain(`${name}Prices`)
    expect(prices.account).toBeUndefined()
    // Nothing else about them is different.
    const { account, sockets, atPractice, ...rest } = whole
    expect(account).toBeDefined()
    for (const key of Object.keys(rest) as Array<keyof typeof rest>) {
      expect(prices[key]).toBe(rest[key] as any)
    }

    const exchange = createExchange(prices)
    try {
      expect(exchange.has.connect).toBe(false)
      let error: unknown
      try {
        exchange.connect({ key: {} })
      } catch (thrown) {
        error = thrown
      }
      expect(isExchangeError(error) && error.kind).toBe('refused')
      expect(String(error)).toContain('takes no orders from here')
    } finally {
      exchange.close()
    }
  })

  it.each(names)('come without that code at $id', async ({ id, name }) => {
    const files = await carried(id, `${name}Prices`)
    expect(files.some((path) => core.test(path))).toBe(true)
    expect(files.filter((path) => FOR_ACCOUNTS.test(path))).toEqual([])
  })

  it('is about code that is there when somebody trades', async () => {
    const files = await carried('okx', 'okx')
    expect(
      files.filter((path) => FOR_ACCOUNTS.test(path)).length,
    ).toBeGreaterThan(5)
  })
})

describe('A page that makes requests only', () => {
  it('leaves out subscriptions, sessions and accounts', async () => {
    const files = await carried('okx', 'okxPrices', 'createMarketReader')
    expect(files.some((path) => core.test(path))).toBe(true)
    expect(
      files.filter(
        (path) =>
          FOR_ACCOUNTS.test(path) ||
          /core\/(session|socket|pool|wake|traded|asked)\.[jt]s$/.test(path),
      ),
    ).toEqual([])
  })

  it('reads the same market, bars and book, even with just fetch', async () => {
    const of = market('A', { contractSize: 0.01 })
    const bar = { ts: 60_000, open: 2, close: 3, high: 3, low: 1, volume: 300 }
    const net = new FakeNet()
      .answer('/markets', [of])
      .answer('/candles', [bar])
      .answer('/book', {
        bids: [
          [1, 200],
          [2, 50],
        ],
        asks: [[4, 100]],
        ts: 5,
      })
    const reader = createMarketReader(pretend(), {
      network: { fetch: net.network.fetch },
      bookLevels: 1,
    })
    const name = { base: 'A', quote: 'USD' }
    expect(reader.has).toMatchObject({
      book: true,
      watchBook: false,
      watchTrades: false,
      watchTicker: false,
      watchCandles: false,
      connect: false,
    })
    expect('watchBook' in reader).toBe(false)
    expect('connect' in reader).toBe(false)
    expect(await reader.market(name)).toEqual(of)
    expect(await reader.candles(name, '1m', { limit: 1 })).toEqual([
      { ...bar, volume: 3 },
    ])
    expect(await reader.book(name)).toEqual({
      bids: [[2, 0.5]],
      asks: [[4, 1]],
      ts: 5,
    })
    reader.close()
    await expect(reader.book(of)).rejects.toMatchObject({ kind: 'closed' })
    expect(net.sockets).toBeEmpty()
  })

  it('reports tickers that require a socket as unavailable', async () => {
    const net = new FakeNet()
    const reader = createMarketReader(pretend({ hearsTickers: true }), {
      network: net.network,
    })
    expect(reader.has.ticker).toBe(false)
    expect(reader.has.tickers).toBe(false)
    await expect(
      reader.ticker({ base: 'A', quote: 'USD' }),
    ).rejects.toMatchObject({ kind: 'refused' })
    await expect(reader.tickers()).rejects.toMatchObject({ kind: 'refused' })
    expect(net.asked).toBeEmpty()
    reader.close()
  })
})
