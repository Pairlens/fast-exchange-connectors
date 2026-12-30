// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { createExchange } from '../core/exchange'
import { ExchangeError } from '../errors'
import { FakeNet, keptList, market, pretend, until, wait } from './pretend'
import type { Exchange, ExchangeOptions } from '../core/exchange'
import type { StreamState } from '../core/watch'
import type { ExchangeFile } from '../format'

let open: Exchange | null = null
afterEach(() => open?.close())

const A = market('A')
const news = (last: number) => ({ on: 'ticker:AUSD', ticker: { last } })

function start(
  more: Partial<ExchangeFile> = {},
  options: ExchangeOptions = {},
) {
  const net = new FakeNet().answer('/markets', [A])
  const file = pretend(more)
  const exchange = createExchange(file, {
    network: net.network,
    markets: keptList(file, [A]),
    ...options,
  })
  open = exchange
  const joined = () =>
    until(() => net.sockets.length > 0 && net.socket.sent.length > 0)
  return { net, exchange, joined }
}

/** What comes out where uncaught errors do, while `run` goes on. */
async function uncaught(run: () => Promise<void>): Promise<Array<unknown>> {
  const found: Array<unknown> = []
  const { queueMicrotask: later } = globalThis
  const spy = spyOn(globalThis, 'queueMicrotask').mockImplementation((go) =>
    later(() => {
      try {
        go()
      } catch (error) {
        found.push(error)
      }
    }),
  )
  try {
    await run()
    await wait(1)
  } finally {
    spy.mockRestore()
  }
  return found
}

describe('whoever watches', () => {
  it('is told nothing before they can stop it', async () => {
    const { net, exchange, joined } = start()
    exchange.watchTicker(A, () => {})
    await joined()
    net.socket.says(news(5))
    let heard = 0
    // With a price that is there already, this would read `stop` too early.
    const stop: () => void = exchange.watchTicker(A, () => {
      heard++
      stop()
    })
    expect(heard).toBe(0)
    await wait(1)
    net.socket.says(news(6))
    expect(heard).toBe(1)
  })

  it('does not keep the others from hearing with a mistake of theirs', async () => {
    const { net, exchange, joined } = start()
    const heard: Array<number> = []
    const errors = await uncaught(async () => {
      exchange.watchTicker(A, () => {
        throw new Error('a mistake in an app')
      })
      exchange.watchTicker(A, ({ last }) => heard.push(last))
      await joined()
      net.socket.says(news(5), news(6))
    })
    expect(heard).toEqual([5, 6])
    // And it is not swallowed.
    expect(errors.map(String)).toEqual([
      'Error: a mistake in an app',
      'Error: a mistake in an app',
    ])
  })

  it('is told once that it starts, also when its market is looked up', async () => {
    const { net, exchange, joined } = start({}, { markets: undefined })
    const states: Array<StreamState['is']> = []
    exchange.watchTicker(
      { base: 'A', quote: 'USD' },
      () => {},
      ({ is }) => states.push(is),
    )
    await joined()
    net.socket.says(news(5))
    expect(states).toEqual(['starting', 'live'])
  })

  it('is told why, as an error of ours, when nothing can be reached', async () => {
    const { net, exchange } = start()
    net.refuseSockets = true
    const states: Array<StreamState> = []
    exchange.watchTicker(
      A,
      () => {},
      (state) => states.push(state),
    )
    await until(() => states.length > 1)
    const [, last] = states
    expect(last.is).toBe('waiting')
    if (last.is !== 'waiting') return
    expect(last.error).toBeInstanceOf(ExchangeError)
    expect(last.error).toMatchObject({ kind: 'network', exchange: 'pretend' })
    expect(last.error.cause).toBeInstanceOf(Error)
  })
})

describe('a watch that will never bring anything', () => {
  const states = (
    watch: (on: (state: StreamState) => void) => () => void,
  ): Promise<Array<StreamState>> => {
    const found: Array<StreamState> = []
    watch((state) => found.push(state))
    return wait(20).then(() => found)
  }
  const refusals = (all: Array<StreamState>) =>
    all.flatMap((state) => (state.is === 'refused' ? [state.error.kind] : []))

  it('says so, and never throws at whoever asked', async () => {
    const { exchange } = start({ watchTrades: undefined })
    const none = () => {}
    expect(
      refusals(await states((on) => exchange.watchTrades(A, none, on))),
    ).toEqual(['refused'])
    expect(
      refusals(await states((on) => exchange.watchCandles(A, '1w', none, on))),
    ).toEqual(['unlisted'])
    const nobodys = { base: 'NEW', quote: 'USD' }
    expect(
      refusals(await states((on) => exchange.watchTicker(nobodys, none, on))),
    ).toEqual(['unlisted'])
    exchange.close()
    expect(
      refusals(await states((on) => exchange.watchTicker(A, none, on))),
    ).toEqual(['closed'])
  })

  it('says no once, whatever comes after it', async () => {
    const { net, exchange, joined } = start()
    const heard: Array<number> = []
    const all: Array<StreamState> = []
    exchange.watchTicker(
      A,
      ({ last }) => heard.push(last),
      (state) => all.push(state),
    )
    await joined()
    const no = { on: 'ticker:AUSD', refused: 'not here', kind: 'region' }
    net.socket.says(no, no, news(5))
    await wait(5)
    expect(heard).toEqual([])
    expect(refusals(all)).toEqual(['region'])
  })

  it('is told to `onError` where nobody looks at the state of it', async () => {
    const errors: Array<ExchangeError> = []
    const { exchange } = start(
      { watchTrades: undefined },
      { onError: (error) => errors.push(error) },
    )
    exchange.watchTrades(A, () => {})
    await wait(5)
    expect(errors.map(({ kind }) => kind)).toEqual(['refused'])
  })

  it('is told to the console when nobody listens at all', async () => {
    const said = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { exchange } = start({ watchTrades: undefined })
      exchange.watchTrades(A, () => {})
      await wait(5)
      expect(said).toHaveBeenCalledTimes(1)
    } finally {
      said.mockRestore()
    }
  })
})

describe('the name of a market', () => {
  const both = [A, market('A', { id: 'A-PERP', kind: 'perp', settle: 'USD' })]
  const file = pretend()
  const markets = keptList(file, both)

  it('without what it settles in is the one for coins', async () => {
    const { exchange } = start({}, { markets })
    const name = { base: 'A', quote: 'USD' }
    expect(await exchange.market(name)).toMatchObject({ id: 'AUSD' })
    expect(await exchange.market({ ...name, settle: 'USD' })).toMatchObject({
      id: 'A-PERP',
    })
  })

  it('says what is missing when there is only a contract', async () => {
    const { exchange } = start({}, { markets: keptList(file, [both[1]]) })
    await expect(exchange.market({ base: 'A', quote: 'USD' })).rejects.toThrow(
      'settle',
    )
  })
})
