// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** Requests: the budget, the no in each of its forms, and what it lists. */
import { describe, expect, it } from 'bun:test'
import { inTurn } from '../core/asker'
import { createExchange } from '../core/exchange'
import { isExchangeError } from '../errors'
import { FakeNet, keptList, market, pretend, until, wait } from './pretend'
import type { Exchange, ExchangeOptions, KeptMarkets } from '../core/exchange'
import type { ExchangeFile } from '../format'
import type { Market } from '../types'

function start(
  more: Partial<ExchangeFile> = {},
  options: ExchangeOptions = {},
) {
  const net = new FakeNet().answer('/markets', [market('A'), market('kPEPE')])
  const exchange = createExchange(pretend(more), {
    network: net.network,
    ...options,
  })
  return { net, exchange }
}

const kindOf = async (what: Promise<unknown>) => {
  try {
    await what
    return 'fine'
  } catch (error) {
    if (!isExchangeError(error)) throw error
    return [error.kind, error.said, error.retryAfterMs]
  }
}
const asIs = (answer: any) => answer
const no = (status: number, headers = {}, body = '<html>') =>
  new Response(body, { status, headers })

describe('a no', () => {
  it.each([
    [429, { 'Retry-After': '3' }, ['busy', null, 3000]],
    [429, {}, ['busy', null, 10_000]],
    [451, {}, ['region', null, null]],
    [401, {}, ['key', null, null]],
    [400, {}, ['refused', null, null]],
    [502, {}, ['network', null, null]],
    [200, {}, ['unreadable', null, null]],
  ])('with a %i %j is a %j', async (status, headers, kind) => {
    const { net, exchange } = start()
    net.answer('AUSD', no(status, headers))
    expect(await kindOf(exchange.book(market('A')))).toEqual(kind)
  })

  it('can come with a 200, in words of its own (OKX, ByBit)', async () => {
    const { net, exchange } = start({
      refusal: (_, answer) =>
        answer.code === '0' ? null : { kind: 'region', said: answer.msg },
    })
    net.answer('AUSD', { code: '51155', msg: 'not in your country' })
    expect(await kindOf(exchange.book(market('A')))).toEqual([
      'region',
      'not in your country',
      null,
    ])
  })

  it('is a network error when nobody answers, and unreadable when it changed', async () => {
    const { net, exchange } = start({
      ticker: () => ({ to: '/ticker', read: (answer) => answer.data.last }),
    })
    expect(await kindOf(exchange.book(market('A')))).toEqual([
      'network',
      null,
      null,
    ])
    net.answer('/ticker', { something: 'else' })
    expect(await kindOf(exchange.ticker(market('A')))).toEqual([
      'unreadable',
      null,
      null,
    ])
  })

  it('to being asked too often holds everybody else back', async () => {
    const { net, exchange } = start()
    net.answer('AUSD', no(429, { 'Retry-After': '0.1' }))
    net.answer('BUSD', { bids: [], asks: [] })
    await kindOf(exchange.book(market('A')))
    const began = Date.now()
    await exchange.book(market('B'))
    expect(Date.now() - began).toBeGreaterThanOrEqual(90)
  })

  describe('that is over in a moment', () => {
    const busyFor = (retryAfterMs: number) =>
      start({
        refusal: (status) =>
          status === 429 ? { kind: 'busy', retryAfterMs } : null,
      })
    const book = { bids: [], asks: [] }

    it('is waited for, and nobody hears of it', async () => {
      const { net, exchange } = busyFor(20)
      net.answer('AUSD', no(429), no(429), book)
      const began = Date.now()
      expect(await kindOf(exchange.book(market('A')))).toBe('fine')
      expect(Date.now() - began).toBeGreaterThanOrEqual(35)
      expect(net.asked).toHaveLength(3)
    })

    it('is told when it goes on', async () => {
      const { net, exchange } = busyFor(20)
      net.answer('AUSD', no(429))
      const busy = ['busy', null, 20]
      expect(await kindOf(exchange.book(market('A')))).toEqual(busy)
      expect(net.asked).toHaveLength(4)
    })

    it('is told at once when it takes longer', async () => {
      const { net, exchange } = busyFor(60_000)
      net.answer('AUSD', no(429))
      const busy = ['busy', null, 60_000]
      expect(await kindOf(exchange.book(market('A')))).toEqual(busy)
      expect(net.asked).toHaveLength(1)
    })
  })
})

describe('what can be asked for several at once', () => {
  const several = (more: Partial<ExchangeFile> = {}) =>
    start({
      ticker: (of) => {
        const to = (names: Array<string>) => `/several?${names.join()}`
        return {
          to: to([of.id]),
          weight: 5,
          together: { name: of.id, most: 3, to },
          read: (all: Record<string, number>) => ({ last: all[of.id] }),
        }
      },
      ...more,
    })
  const paths = (net: FakeNet) =>
    net.asked.map((url) => url.replace('https://pretend.test', ''))
  const last = async (exchange: Exchange, base: string) =>
    (await exchange.ticker(market(base))).last

  it('leaves as one, and everybody finds their own', async () => {
    const { net, exchange } = several()
    net.answer('/several', { AUSD: 1, BUSD: 2 })
    const all = await Promise.all([
      last(exchange, 'A'),
      last(exchange, 'B'),
      last(exchange, 'A'),
    ])
    expect(all).toEqual([1, 2, 1])
    expect(paths(net)).toEqual(['/several?AUSD,BUSD'])
    await last(exchange, 'B')
    expect(paths(net)).toEqual(['/several?AUSD,BUSD', '/several?BUSD'])
  })

  it('leaves as two when there are too many', async () => {
    const { net, exchange } = several()
    net.answer('/several', { AUSD: 1, BUSD: 2, CUSD: 3, DUSD: 4 })
    const all = ['A', 'B', 'C', 'D'].map((base) => last(exchange, base))
    expect(await Promise.all(all)).toEqual([1, 2, 3, 4])
    expect(paths(net)).toEqual(['/several?AUSD,BUSD,CUSD', '/several?DUSD'])
  })

  it('takes along who comes while it waits for its turn', async () => {
    const { net, exchange } = several({ budget: { weight: 5, perMs: 60 } })
    net.answer('/several', { AUSD: 1, BUSD: 2, CUSD: 3 })
    await last(exchange, 'A')
    const second = last(exchange, 'B')
    await wait(20)
    expect(await Promise.all([second, last(exchange, 'C')])).toEqual([2, 3])
    expect(paths(net)).toEqual(['/several?AUSD', '/several?BUSD,CUSD'])
  })

  it('is asked one by one when one of them is not wanted', async () => {
    const { net, exchange } = several()
    net
      .answer('?AUSD,BUSD', no(400, {}, '{"error":"no such market"}'))
      .answer('?AUSD', { AUSD: 1 })
      .answer('?BUSD', no(400, {}, '{"error":"no such market"}'))
    const [one, two] = await Promise.allSettled([
      last(exchange, 'A'),
      last(exchange, 'B'),
    ])
    expect(one).toMatchObject({ status: 'fulfilled', value: 1 })
    expect(two).toMatchObject({ reason: { kind: 'refused' } })
  })

  it('is not asked again when the trouble is not about one of them', async () => {
    const { net, exchange } = several()
    net.answer('/several', no(502))
    const all = [last(exchange, 'A'), last(exchange, 'B')]
    for (const { status } of await Promise.allSettled(all)) {
      expect(status).toBe('rejected')
    }
    expect(net.asked).toHaveLength(1)
  })
})

describe('a no with something behind it', () => {
  type Ask = ReturnType<NonNullable<ExchangeFile['markets']>>[number]
  const waits = ([days, ...shorter]: Array<number>): Ask => ({
    to: `/wait?${days}`,
    read: asIs,
    orElse: (said) =>
      said !== 'too long'
        ? null
        : shorter.length > 0
          ? waits(shorter)
          : { answer: [market('NONE')] },
  })
  const asked = (days: Array<number>, ...answers: Array<unknown>) => {
    const { net, exchange } = start({ markets: () => [waits(days)] })
    net.answer('/wait', ...answers)
    return { net, all: exchange.markets() }
  }
  const tooLong = () => no(400, {}, 'too long')

  it('is asked again the way its file says', async () => {
    const { net, all } = asked([30, 7, 1], tooLong, tooLong, [market('A')])
    expect((await all).map(({ base }) => base)).toEqual(['A'])
    expect(net.asked.map((url) => url.split('?')[1])).toEqual(['30', '7', '1'])
  })

  it('may be an answer after all', async () => {
    const { net, all } = asked([30], tooLong)
    expect((await all).map(({ base }) => base)).toEqual(['NONE'])
    expect(net.asked).toHaveLength(1)
  })

  it('is a no for any other reason, and never asked twice for trouble', async () => {
    const other = asked([30, 7], no(400, {}, 'not you'))
    expect(await kindOf(other.all)).toEqual(['refused', 'not you', null])
    expect(other.net.asked).toHaveLength(1)
    const trouble = asked([30, 7], no(502, {}, 'too long'))
    expect(await kindOf(trouble.all)).toEqual(['network', 'too long', null])
    expect(trouble.net.asked).toHaveLength(1)
  })
})

describe('a list in pages', () => {
  const paged = (): Partial<ExchangeFile> => ({
    markets: () => [
      {
        to: '/pages',
        next: ({ then }) => (then ? `/pages?${then}` : null),
        read: (all) => all.flatMap(({ list }: { list: unknown }) => list),
      },
    ],
  })

  it('is all of them, in order', async () => {
    const { net, exchange } = start(paged())
    net
      .answer('/pages?2', { list: [market('B')], then: '3' })
      .answer('/pages?3', { list: [market('C')] })
      .answer('/pages', { list: [market('A')], then: '2' })
    const all = await exchange.markets()
    expect(all.map(({ base }) => base)).toEqual(['A', 'B', 'C'])
    expect(net.asked).toHaveLength(3)
  })

  it('may be told where a page came from, when its answer does not say', async () => {
    const { net, exchange } = start({
      markets: () => [
        {
          to: '/pages?1',
          next: (all: Array<unknown>, to) =>
            all.length > 0 ? `/pages?${Number(to.split('?')[1]) + 1}` : null,
          read: (all: Array<Array<any>>) => all.flat(),
        },
      ],
    })
    net
      .answer('/pages?1', [market('A')])
      .answer('/pages?2', [market('B')])
      .answer('/pages?3', [])
    expect((await exchange.markets()).map(({ base }) => base)).toEqual([
      'A',
      'B',
    ])
  })

  it('is none of them when one is missing', async () => {
    const { net, exchange } = start(paged())
    net
      .answer('/pages?2', no(451))
      .answer('/pages', { list: [market('A')], then: '2' })
    expect(await kindOf(exchange.markets())).toEqual(['region', null, null])
  })

  it('that never ends is not a list', async () => {
    const { net, exchange } = start({
      ...paged(),
      budget: { weight: 10_000, perMs: 1_000 },
    })
    net.answer('/pages', { list: [market('A')], then: '2' })
    expect(await kindOf(exchange.markets())).toEqual(['unreadable', null, null])
    expect(net.asked).toHaveLength(100)
  })
})

describe('a request', () => {
  it('lets orders pass a read and waits for every order before the next signed read', async () => {
    const first = Promise.withResolvers<void>()
    const order = Promise.withResolvers<void>()
    const cancel = Promise.withResolvers<void>()
    const sent: Array<string> = []
    const ask = inTurn(async ({ to, read }) => {
      sent.push(to)
      if (to === '/balances') await first.promise
      if (to === '/order') await order.promise
      if (to === '/cancel') await cancel.promise
      return read(to)
    })
    const send = (to: string, urgent?: true) =>
      ask(
        { to, signed: true, urgent, read: (text: string) => text },
        async () => ({ to }),
      )

    const balances = send('/balances').catch((error) => error)
    await until(() => sent.length === 1)
    const positions = send('/positions')
    const placed = send('/order', true).catch((error) => error)
    const cancelled = send('/cancel', true)
    expect(sent).toEqual(['/balances', '/order', '/cancel'])

    const lost = new Error('No answer')
    first.reject(lost)
    expect(await balances).toBe(lost)
    order.reject(lost)
    expect(await placed).toBe(lost)
    await wait(0)
    expect(sent).not.toContain('/positions')
    cancel.resolve()
    expect(await cancelled).toBe('/cancel')
    expect(await positions).toBe('/positions')
    expect(sent).toEqual(['/balances', '/order', '/cancel', '/positions'])
  })

  it('goes out once when it is asked twice at the same time', async () => {
    const { net, exchange } = start()
    net.answer('AUSD', { bids: [[1, 1]], asks: [] })
    const [one, two] = await Promise.all([
      exchange.book(market('A')),
      exchange.book(market('A')),
    ])
    expect(net.asked).toHaveLength(1)
    expect(one.bids).toEqual(two.bids)
    await exchange.book(market('A'))
    expect(net.asked).toHaveLength(2)
  })

  it('takes its weight out of the budget', async () => {
    const { net, exchange } = start({
      budget: { weight: 10, perMs: 80 },
      book: (of) => ({ to: `/${of.id}`, weight: 5, read: (answer) => answer }),
    })
    net.answer('USD', { bids: [], asks: [] })
    const all = ['A', 'B', 'C'].map((base) => exchange.book(market(base)))
    await wait(30)
    expect(net.asked).toHaveLength(2)
    await Promise.all(all)
    expect(net.asked).toHaveLength(3)
  })

  it('waits for nothing on another path where each has its own (OKX)', async () => {
    const { net, exchange } = start({
      budget: { weight: 10, perMs: 80, eachPath: true },
      book: ({ id }) => ({ to: `/book?of=${id}`, weight: 5, read: asIs }),
      ticker: ({ id }) => ({ to: `/price?of=${id}`, weight: 5, read: asIs }),
    })
    net.answer('/book', { bids: [], asks: [] }).answer('/price', { last: 1 })
    const all = ['A', 'B', 'C'].map((base) => exchange.book(market(base)))
    await exchange.ticker(market('A'))
    const paths = net.asked.map((url) => new URL(url).pathname)
    expect(paths.sort()).toEqual(['/book', '/book', '/price'])
    await Promise.all(all)
    expect(net.asked).toHaveLength(4)
  })

  it('goes before the lines of a list, which can wait', async () => {
    const { net, exchange } = start({
      budget: { weight: 1, perMs: 30 },
      timeframes: { '1h': '60' },
      candles: ({ id }) => ({ to: `/line?of=${id}`, read: asIs }),
    })
    const candle = { ts: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 }
    net.answer('/line', [candle])
    const of = (base: string, canWait?: boolean) =>
      exchange.candles(market(base), '1h', { limit: 1, canWait })
    await Promise.all([of('A', true), of('B', true), of('C')])
    expect(net.asked.map((url) => url.split('=')[1])).toEqual([
      'CUSD',
      'AUSD',
      'BUSD',
    ])
  })

  it('does not leave a web page that may not read the answer', async () => {
    const more: Partial<ExchangeFile> = {
      book: (of) => ({
        to: `/${of.id}`,
        weight: 1,
        needsApp: true,
        read: asIs,
      }),
    }
    const inApp = start(more)
    inApp.net.answer('USD', { bids: [], asks: [] })
    await inApp.exchange.book(market('A'))
    const { network } = inApp.net
    const { exchange } = start(more, {
      network: { ...network, isWebPage: true },
    })
    expect(await kindOf(exchange.book(market('A')))).toEqual([
      'needs-app',
      null,
      null,
    ])
    expect(inApp.net.asked).toHaveLength(1)
  })

  it('may have an answer for a web page that cannot have the real one', async () => {
    const more: Partial<ExchangeFile> = {
      book: (of) => ({
        to: `/${of.id}`,
        needsApp: { answers: { all: [] } },
        read: ({ all }) => ({ bids: all, asks: all }),
      }),
    }
    const { net } = start()
    const { exchange } = start(more, {
      network: { ...net.network, isWebPage: true },
    })
    expect(await exchange.book(market('A'))).toMatchObject({ bids: [] })
    expect(net.asked).toEqual([])
  })

  it('has no test network where there is none', () => {
    expect(() => start({}, { paper: true })).toThrow('no test network')
  })

  it('may ask a test network something else (HTX)', async () => {
    const site: Partial<ExchangeFile> = {
      rest: ({ paper }) => (paper ? 'https://try.test' : 'https://real.test'),
      ticker: () => ({ to: '/old', read: ({ last }) => ({ last }) }),
      atPractice: {
        ticker: () => ({ to: '/new', read: ({ px }) => ({ last: px }) }),
      },
    }
    const real = start(site)
    real.net.answer('/old', { last: 1 })
    expect(await real.exchange.ticker(market('A'))).toMatchObject({ last: 1 })
    const practice = start(site, { paper: true })
    practice.net.answer('https://try.test/new', { px: 2 })
    expect(await practice.exchange.ticker(market('A'))).toMatchObject({
      last: 2,
    })
  })
})

describe('what it lists', () => {
  const name = { base: 'A', quote: 'USD' }

  it('is asked for once, and found by name', async () => {
    const { net, exchange } = start()
    expect((await exchange.market(name)).id).toBe('AUSD')
    // An app that writes every name large finds it too.
    const large = { base: 'KPEPE', quote: 'USD' }
    expect((await exchange.market(large)).id).toBe('kPEPEUSD')
    expect(await kindOf(exchange.market({ ...name, base: 'B' }))).toEqual([
      'unlisted',
      null,
      null,
    ])
    expect(net.asked).toHaveLength(1)
  })

  it('prefers exact names and keeps list order for ties, including perpetuals', async () => {
    const perp = market('AA', { kind: 'perp', settle: 'USD', id: 'perp' })
    const mixed = market('aA', { id: 'mixed' })
    const exact = market('AA', { id: 'exact' })
    const list = [perp, mixed, exact, market('AA', { id: 'last' })]
    const { exchange } = start({}, { markets: keptList(pretend(), list) })
    const asked = { base: 'AA', quote: 'USD' }
    expect(await exchange.market(asked)).toBe(exact)
    expect(await exchange.market({ ...asked, base: 'aa' })).toBe(mixed)
    expect(await exchange.market({ ...asked, settle: 'usd' })).toBe(perp)
    // Neither the saved list nor an array handed out for display owns the index.
    list.length = 0
    const displayed = await exchange.markets()
    displayed.reverse()
    displayed.pop()
    expect(await exchange.market(asked)).toBe(exact)
    expect(await exchange.markets()).toHaveLength(4)
    exchange.close()
  })

  it('keeps spot and settlement distinct before and after indexing a long list', async () => {
    const perp = market('AA', { kind: 'perp', settle: 'USD', id: 'perp' })
    const spot = market('AA')
    const many = Array.from({ length: 50 }, (_, i) => market('A' + i))
    const { exchange } = start(
      {},
      { markets: keptList(pretend(), [perp, spot, ...many]) },
    )
    const name = { base: 'AA', quote: 'USD' }
    for (let pass = 0; pass < 2; pass++) {
      expect(await exchange.market({ ...name, settle: 'USD' })).toBe(perp)
      expect(await exchange.market(name)).toBe(spot)
      expect(await exchange.market(name)).toBe(spot)
      for (const item of many)
        expect(await exchange.market({ base: item.base, quote: 'USD' })).toBe(
          item,
        )
    }
    exchange.close()
  })

  it('uses the replacement list for both names and ticker contract sizes', async () => {
    const price = { id: 'AUSD', ticker: { last: 12, volume24h: 10 } }
    const { net, exchange } = start(
      {
        tickers: () => ({ asks: [], read: () => [price] }),
      },
      {
        markets: keptList(pretend(), [market('A')], {
          at: Date.now() - 120_000,
        }),
        onMarkets: ({ list }) => {
          list.length = 0
        },
      },
    )
    expect((await exchange.tickers()).get('AUSD')?.volume24h).toBe(10)
    expect((await exchange.market(name)).contractSize).toBe(1)
    net.answer('/markets', [market('A', { contractSize: 0.1 }), market('B')])
    await exchange.market({ ...name, base: 'B' })
    expect((await exchange.market(name)).contractSize).toBe(0.1)
    expect((await exchange.tickers()).get('AUSD')?.volume24h).toBe(1)
    exchange.close()
  })

  it('starts no socket if the exchange closed while looking for a market', async () => {
    const { net, exchange } = start()
    const { promise, resolve } = Promise.withResolvers<Array<Market>>()
    net.answer('/markets', () => promise)
    exchange.watchBook(name, () => {})
    await until(() => net.asked.length > 0)
    exchange.close()
    resolve([market('A')])
    await wait(10)
    expect(net.sockets).toHaveLength(0)
  })

  it('stops a pending watch even when the market lookup fails late', async () => {
    const { net, exchange } = start()
    const { promise, reject } = Promise.withResolvers<Array<Market>>()
    net.answer('/markets', () => promise)
    const states: Array<string> = []
    exchange.watchBook(
      name,
      () => {},
      (state) => states.push(state.is),
    )
    await until(() => net.asked.length > 0)
    exchange.close()
    reject(new Error('offline'))
    await wait(10)
    expect(states).toEqual(['starting'])
    expect(net.sockets).toHaveLength(0)
  })

  it('may still be on its way out of a storage', async () => {
    const kept = keptList(pretend(), [market('OLD')])
    const { net, exchange } = start({}, { markets: wait(5).then(() => kept) })
    expect((await exchange.market({ ...name, base: 'OLD' })).id).toBe('OLDUSD')
    expect(await exchange.markets()).toHaveLength(1)
    expect(net.asked).toHaveLength(0)
    const none = start({}, { markets: Promise.reject(new Error('locked')) })
    expect((await none.exchange.market(name)).id).toBe('AUSD')
  })

  it('is asked for again when a new coin is not in an old list', async () => {
    const at = Date.now() - 120_000
    const saved: Array<number> = []
    const { net, exchange } = start(
      {},
      {
        markets: keptList(pretend(), [market('OLD')], { at }),
        onMarkets: ({ list }) => saved.push(list.length),
      },
    )
    expect((await exchange.market({ ...name, base: 'OLD' })).id).toBe('OLDUSD')
    expect(net.asked).toHaveLength(0)
    expect((await exchange.market(name)).id).toBe('AUSD')
    expect(saved).toEqual([2])
  })

  it('answers at once when it is old, and is new the next time', async () => {
    const at = Date.now() - 3 * 24 * 3_600_000
    const { net, exchange } = start(
      {
        tickers: () => ({
          asks: [{ to: '/prices', read: asIs }],
          read: ([all]) => all,
        }),
      },
      { markets: keptList(pretend(), [market('OLD')], { at }) },
    )
    let arrives = (_: Array<Market>): void => {}
    const underway = new Promise((resolve) => (arrives = resolve))
    net.answer('/prices', [{ id: 'OLDUSD', ticker: { last: 2 } }])
    net.answer('/markets', () => underway)
    const ids = async () => (await exchange.markets()).map(({ id }) => id)
    expect(await ids()).toEqual(['OLDUSD'])
    expect((await exchange.tickers()).get('OLDUSD')).toMatchObject({ last: 2 })
    arrives([market('NEW')])
    await wait(5)
    expect(await ids()).toEqual(['NEWUSD'])
    // Whoever asked in between did not make it be fetched twice.
    expect(net.asked.filter((url) => url.includes('/markets'))).toHaveLength(1)
  })

  it('is waited for when it is older than a week', async () => {
    const at = Date.now() - 8 * 24 * 3_600_000
    const { exchange } = start(
      {},
      { markets: keptList(pretend(), [market('OLD')], { at }) },
    )
    expect((await exchange.markets()).map(({ id }) => id)).toContain('AUSD')
  })

  it('is another one where the exchange is another one (Binance.US)', async () => {
    const saved: Array<KeptMarkets> = []
    const { net, exchange } = start(
      {
        rest: ({ region }) =>
          region === 'US' ? 'https://us.test' : 'https://pretend.test',
      },
      {
        markets: Promise.resolve({
          list: [market('YANKEE')],
          at: Date.now(),
          from: 'https://us.test',
        }),
        onMarkets: (kept) => saved.push(kept),
      },
    )
    // What was kept there is not listed here.
    expect(await kindOf(exchange.market({ ...name, base: 'YANKEE' }))).toEqual([
      'unlisted',
      null,
      null,
    ])
    expect(saved).toMatchObject([{ from: 'https://pretend.test' }])
    exchange.setRegion('US')
    expect((await exchange.markets()).map(({ id }) => id)).toEqual([
      'YANKEEUSD',
    ])
    expect(await kindOf(exchange.market(name))).toEqual([
      'unlisted',
      null,
      null,
    ])
    exchange.setRegion(null)
    expect((await exchange.market(name)).id).toBe('AUSD')
    expect(net.asked).toEqual(['https://pretend.test/markets'])
  })

  it('goes to where it was asked, when somebody moves meanwhile', async () => {
    const saved: Array<KeptMarkets> = []
    const { net, exchange } = start(
      { rest: ({ region }) => `https://${region ?? 'home'}.test` },
      { onMarkets: (kept) => saved.push(kept) },
    )
    net.answer('/markets', [market('A'), market('kPEPE')], [market('YANKEE')])
    const here = exchange.markets()
    await until(() => net.asked.length > 0)
    exchange.setRegion('US')
    const there = exchange.markets()
    expect(await here).toHaveLength(2)
    expect(await there).toHaveLength(1)
    expect(saved.map(({ from, list }) => [from, list.length])).toEqual([
      ['https://home.test', 2],
      ['https://US.test', 1],
    ])
  })

  it('stays as it was when a new one cannot be had', async () => {
    const { net, exchange } = start(
      {},
      { markets: keptList(pretend(), [market('OLD')], { at: 1 }) },
    )
    net.answer('/markets', no(500))
    expect(await exchange.markets()).toHaveLength(1)
  })

  it('does not hold up a chart the file is sure about', async () => {
    const { net, exchange } = start({ guess: (base) => market(base) })
    exchange.watchTicker({ base: 'NEW', quote: 'USD' }, () => {})
    await until(() => net.sockets.length > 0 && net.socket.sent.length > 0)
    expect(net.socket.asked).toEqual(['+ticker:NEWUSD'])
    exchange.close()
  })

  it('asks for the list behind a chart that did not wait for it', async () => {
    let isKept = false
    const { net, exchange } = start(
      { guess: (base) => market(base) },
      { onMarkets: () => (isKept = true) },
    )
    net.answer('/markets', [market('BTC')])
    exchange.watchTicker({ base: 'BTC', quote: 'USD' }, () => {})
    await until(() => isKept)
    expect(await exchange.markets()).toHaveLength(1)
    exchange.close()
  })

  it('does not guess at a kind that nobody asked for', async () => {
    const { net, exchange } = start(
      { kinds: ['spot', 'perp'], guess: (base) => market(base) },
      { kinds: ['perp'] },
    )
    exchange.watchTicker({ base: 'NEW', quote: 'USD' }, () => {})
    await until(() => net.asked.length > 0)
    expect(net.sockets).toHaveLength(0)
    exchange.close()
  })

  it('tells a watch that waits for it how it went', async () => {
    const { net, exchange } = start()
    const states: Array<string> = []
    exchange.watchTicker(
      { base: 'NOPE', quote: 'USD' },
      () => {},
      ({ is }) => states.push(is),
    )
    await until(() => states.includes('refused'))
    expect(states).toEqual(['starting', 'refused'])
    expect(net.sockets).toHaveLength(0)
    exchange.close()
  })
})
