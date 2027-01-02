// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** One order out of the pieces an exchange tells it in. */
import { afterEach, describe, expect, it } from 'bun:test'
import {
  addNews,
  fillsOf,
  joinNews,
  createOrderKeeper,
  wholeOrder,
} from '../core/order-keeper'
import { market, until, wait } from './pretend'
import type { Fill, OrderNews, OrderOut } from '../format'
import type { OrderKeeper, OrderKeeperOptions } from '../core/order-keeper'
import type { AccountOrder } from '../types'

const A = market('A')

const news = (more: Partial<OrderNews> = {}): OrderNews => ({
  id: '1',
  marketId: 'AUSD',
  side: 'buy',
  type: 'limit',
  price: '10',
  size: '2',
  filled: '0',
  state: 'open',
  createdAt: 100,
  updatedAt: 100,
  ...more,
})
/** The way a message says it, without what kind of order it is. */
const short = (more: Partial<OrderNews> = {}): OrderNews => {
  const { type: _, ...rest } = news(more)
  return rest
}
const fill = (id: string, more: Partial<Fill> = {}): Fill => ({
  id,
  orderId: '1',
  ownId: null,
  marketId: 'AUSD',
  side: 'buy',
  price: '10',
  size: '1',
  fee: { amount: '0.01', currency: 'USD' },
  ts: 200,
  ...more,
})
const out = (more: Partial<OrderOut> = {}): OrderOut => ({
  id: 'own-1',
  at: 100,
  worth: null,
  gets: null,
  market: A,
  side: 'buy',
  type: 'market',
  size: '2',
  isMoney: false,
  price: '10.5',
  postOnly: false,
  reduceOnly: false,
  trigger: null,
  otherTrigger: null,
  exits: [],
  leverage: null,
  ...more,
})

let keeper: OrderKeeper | null = null
afterEach(() => keeper?.stop())

function start(
  there: { orders?: Array<OrderNews>; fills?: Array<Fill> } = {},
  more: Partial<OrderKeeperOptions> = {},
) {
  const heard: Array<AccountOrder> = []
  const lookedUp: Array<string> = []
  let fillsAsked = 0
  const made = createOrderKeeper({
    market: (id) => (id === 'AUSD' ? A : null),
    order: async (_, id) => {
      lookedUp.push(id)
      return there.orders?.find((each) => each.id === id) ?? null
    },
    fills: async () => {
      fillsAsked++
      return there.fills ?? []
    },
    say: (order) => heard.push(order),
    ...more,
  })
  keeper = made
  const states = () => heard.map(({ state, filled }) => `${state} ${filled}`)
  return { keeper: made, heard, lookedUp, states, asked: () => fillsAsked }
}

describe('an order', () => {
  it('distinguishes a complete fill from a fraction still open', () => {
    const contract = { ...A, contractSize: 0.01 }
    const size = '1000000000000.0000000000000001'
    const filled = '10000000000.000000000000000001'
    for (const amount of [size, size + '0']) {
      expect(
        wholeOrder(news({ size, filled: amount }), contract, null),
      ).toMatchObject({
        size: filled,
        filled,
        state: 'filled',
      })
    }
    expect(
      wholeOrder(news({ size, filled: '1000000000000' }), contract, null),
    ).toMatchObject({
      size: filled,
      filled: '10000000000',
      state: 'open',
    })
    expect(
      wholeOrder(news({ size: '0', filled: size }), contract, null),
    ).toMatchObject({
      size: filled,
      filled,
      state: 'open',
    })
  })

  it('links numbers only on the same market without changing the source orders', () => {
    const original = Object.freeze(news({ id: 'a', nowId: 'b', ownId: 'mine' }))
    const next = Object.freeze(news({ id: 'b', filled: '1', updatedAt: 200 }))
    const other = Object.freeze(news({ id: 'b', marketId: 'BUSD' }))
    const orders = joinNews([original, other, next])
    expect(orders).toHaveLength(2)
    expect(orders[0]).toMatchObject({
      id: 'a',
      ownId: 'mine',
      nowId: 'b',
      filled: '1',
    })
    expect(orders[1]).toEqual(other)
    expect(next.id).toBe('b')
    expect(next.nowId).toBeUndefined()
    expect(original.filled).toBe('0')
  })

  it('owns its first update even when there was no earlier order to merge', () => {
    const { keeper: at, heard } = start()
    const first = Object.freeze(news({ ownId: 'client', updatedAt: undefined }))
    at.takeOrders([first])
    at.takeFills([fill('a')])
    expect(first.updatedAt).toBeUndefined()
    expect(heard).toHaveLength(2)
    expect(heard[1]).toMatchObject({
      clientOrderId: 'client',
      updatedAt: 200,
      filled: '1',
    })
  })

  it('is told once for each thing that happens to it', () => {
    const { keeper: at, states, heard } = start()
    at.takeOrders([news()])
    at.takeOrders([news({ updatedAt: 105 })])
    at.takeFills([fill('a')])
    at.takeFills([fill('a')])
    at.takeOrders([news({ state: 'cancelled', filled: '1' })])
    expect(states()).toEqual(['open 0', 'open 1', 'cancelled 1'])
    expect(heard[2].averagePrice).toBe('10')
  })

  it('is filled when its trades add up, whichever word comes first', () => {
    const { keeper: at, heard, states } = start()
    at.takeOrders([news()])
    at.takeFills([fill('a', { price: '9' }), fill('b', { price: '10' })])
    at.takeOrders([news({ state: 'filled', filled: '2', updatedAt: 210 })])
    expect(states()).toEqual(['open 0', 'filled 2'])
    expect(heard[1]).toMatchObject({
      averagePrice: '9.5',
      fee: { amount: '0.02', currency: 'USD' },
    })
  })

  it('is not told as filled before its price is known', () => {
    const { keeper: at, states } = start()
    at.takeOrders([news({ state: 'filled', filled: '2' })])
    at.takeFills([fill('a')])
    expect(states()).toEqual([])
    at.takeFills([fill('b')])
    expect(states()).toEqual(['filled 2'])
  })

  it('gets its trades by request when they do not come', async () => {
    const old = [fill('a'), fill('b'), fill('c', { orderId: '2' })]
    const { keeper: at, heard, asked } = start({ fills: old })
    at.takeOrders([news({ state: 'filled', filled: '2' })])
    await until(() => heard.length > 0, 3000)
    expect(asked()).toBe(1)
    expect(heard[0]).toMatchObject({ state: 'filled', averagePrice: '10' })
  })

  it('ignores a fill request that outlives its order in the history', async () => {
    let finish: ((all: Array<Fill>) => void) | undefined
    const { keeper: at, heard } = start(
      {},
      {
        fills: () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      },
    )
    at.takeOrders([news({ filled: '1' })])
    await until(() => finish !== undefined, 3000)
    // The old order falls out while the exchange is answering. Another
    // order then arrives under the same number on the same market.
    at.takeOrders(
      Array.from({ length: 1_000 }, (_, i) => news({ id: 'later' + i })),
    )
    at.takeOrders([news({ createdAt: 555, updatedAt: 555 })])
    finish!([fill('old')])
    await wait(0)
    expect(heard).toHaveLength(1001)
    expect(heard.at(-1)).toMatchObject({ id: '1', createdAt: 555, filled: '0' })
  })

  it('stays over when an older word comes late', () => {
    const { keeper: at, states } = start()
    at.takeOrders([news({ state: 'cancelled' }), news()])
    expect(states()).toEqual(['cancelled 0'])
  })

  it('leaves out missing fields without losing a price or a size already known', () => {
    const { keeper: at, heard } = start()
    at.takeOrders([news()])
    const change = Object.freeze(
      news({ price: undefined, size: undefined, state: 'cancelled' }),
    )
    at.takeOrders([change])
    expect(heard.at(-1)).toMatchObject({
      price: '10',
      size: '2',
      state: 'cancelled',
    })
  })

  it('keeps absent fields distinct from explicit null and false', () => {
    const known = Object.freeze(
      news({ ownId: 'original', reduceOnly: true, why: 'reason' }),
    )
    const partial = Object.freeze(
      news({
        ownId: undefined,
        paired: undefined,
        reduceOnly: false,
        why: null,
      }),
    )
    const merged = addNews(known, partial)
    expect(merged.ownId).toBe('original')
    expect(Object.hasOwn(merged, 'paired')).toBe(false)
    expect(merged.reduceOnly).toBe(false)
    expect(merged.why).toBeNull()
  })

  it('that never waited may be over with a part of it', () => {
    const { keeper: at, states } = start()
    at.takeFills([fill('a', { ownId: 'own-1' })])
    at.takeOrders([news({ type: 'market', state: 'cancelled', filled: '1' })])
    expect(states()).toEqual(['cancelled 1'])
  })
})

describe('an order of ours', () => {
  it('is known by our id, also when its trade is the first word', () => {
    const { keeper: at, heard, lookedUp } = start()
    at.sending(out({ trigger: { kind: 'stop', price: '9' }, reduceOnly: true }))
    at.takeFills([fill('a', { ownId: 'own-1' }), fill('b', { ownId: 'own-1' })])
    expect(lookedUp).toEqual([])
    expect(heard).toHaveLength(1)
    expect(heard[0]).toMatchObject({
      id: '1',
      clientOrderId: 'own-1',
      type: 'market',
      // The worst price somebody would take is not what it was placed at.
      price: null,
      trigger: { stop: '9' },
      reduceOnly: true,
      state: 'filled',
    })
  })

  it('keeps its trigger after it went off', () => {
    const { keeper: at, heard } = start()
    at.takeOrders([news({ trigger: { kind: 'target', price: '12' } })])
    at.takeOrders([news({ trigger: null, createdAt: 300, updatedAt: 300 })])
    at.takeOrders([news({ trigger: null, state: 'cancelled' })])
    expect(heard.at(-1)).toMatchObject({
      trigger: { target: '12' },
      createdAt: 100,
      updatedAt: 300,
    })
  })
})

describe('an order that goes on under another number', () => {
  const stop = { kind: 'stop', price: '9' } as const
  const waits = (more: Partial<OrderNews> = {}) =>
    news({ type: 'market', price: null, trigger: stop, ...more })
  const became = (more: Partial<OrderNews> = {}) =>
    news({ id: '9', type: 'market', price: null, ownId: 'theirs', ...more })
  const linked: OrderNews = {
    id: '1',
    marketId: 'AUSD',
    side: 'buy',
    nowId: '9',
  }
  const later = { linksLater: true, holdMs: 30, fills: undefined }

  it('keeps later trades and their fees on the original stop', () => {
    const { keeper: at, heard, lookedUp } = start()
    at.takeOrders([waits(), linked])
    const first = fill('a', { orderId: '9', price: '8' })
    at.takeFills([{ ...first, fee: null }])
    at.takeFills([first, fill('b', { orderId: '9', price: '9' })], true)
    expect(lookedUp).toEqual([])
    expect(heard.at(-1)).toMatchObject({
      id: '1',
      trigger: { stop: '9' },
      state: 'filled',
      filled: '2',
      averagePrice: '8.5',
      fee: { amount: '0.02', currency: 'USD' },
    })
  })

  it('recognizes the new number from the first list of open orders', () => {
    const { keeper: at, heard } = start()
    at.takeList([waits({ nowId: '9' })])
    expect(heard).toHaveLength(0)
    at.takeFills([fill('a', { orderId: '9' })])
    expect(heard).toMatchObject([{ id: '1', filled: '1', averagePrice: '10' }])
  })

  it('finds the execution in a list of trades, scoped to the market', () => {
    const first = fill('a', { orderId: '9' })
    const trades = fillsOf([first, { ...first, marketId: 'other' }])
    expect(trades(linked)).toEqual([first])
    const original = fill('b')
    expect(fillsOf([original])(linked)).toEqual([original])
  })

  it('asks for missing trades under the new number only once', async () => {
    const {
      keeper: at,
      heard,
      asked,
    } = start({
      fills: [
        fill('a', { orderId: '9', size: '2' }),
        fill('b', { orderId: '9', marketId: 'other', price: '11' }),
      ],
    })
    at.takeOrders([waits(), linked, became({ state: 'filled', filled: '2' })])
    await until(() => heard.length > 1, 3000)
    expect(asked()).toBe(1)
    expect(heard.at(-1)).toMatchObject({
      id: '1',
      filled: '2',
      averagePrice: '10',
      fee: { amount: '0.01', currency: 'USD' },
    })
  })

  it('carries over one or several trades already heard under the new number', () => {
    const { keeper: at, heard } = start({}, { fills: undefined })
    for (const count of [1, 2]) {
      const id = 'first-' + count
      const nowId = 'next-' + count
      at.takeOrders([waits({ id }), became({ id: nowId })])
      const trades = Array.from({ length: count }, (_, index) =>
        fill(String(index), { orderId: nowId }),
      )
      at.takeFills(trades)
      at.takeOrders([{ ...linked, id, nowId }])
      expect(heard.at(-1)).toMatchObject({
        id,
        filled: String(count),
        averagePrice: '10',
        trigger: { stop: '9' },
      })
    }
  })

  it('stays the one it was, however late that is said (Binance)', () => {
    const { keeper: at, heard, states } = start({}, later)
    at.sending(out({ trigger: stop }))
    at.takeOrders([waits({ ownId: 'own-1' })])
    at.takeOrders([became()])
    const filled = became({ state: 'filled', filled: '2', averagePrice: '8.9' })
    at.takeOrders(
      [filled],
      [fill('a', { orderId: '9', size: '2', price: '8.9' })],
    )
    expect(states()).toEqual(['open 0'])
    at.takeOrders([linked])
    expect(states()).toEqual(['open 0', 'filled 2'])
    expect(heard[1]).toMatchObject({
      id: '1',
      clientOrderId: 'own-1',
      trigger: { stop: '9' },
      averagePrice: '8.9',
      fee: { amount: '0.01', currency: 'USD' },
    })
  })

  it('is asked for where nobody ever says the new one (Bitget)', async () => {
    const answers = [
      became({ id: '1', nowId: '9', state: 'filled', filled: '2' }),
    ]
    const { keeper: at, states } = start(
      {},
      {
        fills: undefined,
        follows: true,
        order: async () => answers.shift() ?? null,
      },
    )
    at.takeOrders([waits()])
    const { state: _, ...wentOff } = waits()
    at.takeOrders([wentOff])
    await until(() => states().length > 1)
    expect(states()).toEqual(['open 0', 'filled 2'])
  })

  it('is told as itself when nobody says where it came from', async () => {
    const { keeper: at, heard } = start({}, later)
    at.takeOrders([waits()])
    at.takeOrders([became()])
    expect(heard).toHaveLength(1)
    await until(() => heard.length > 1)
    expect(heard[1]).toMatchObject({
      id: '9',
      clientOrderId: 'theirs',
      state: 'open',
    })
    // And joins the other one when that comes after all.
    at.takeOrders([linked, became({ state: 'filled', filled: '2' })])
    expect(heard.at(-1)).toMatchObject({ id: '1', state: 'filled' })
  })

  it('is not mixed up with one of another market', () => {
    const B = { ...A, id: 'BUSD' }
    const { keeper: at, heard } = start(
      {},
      {
        ...later,
        market: (id) => (id === 'BUSD' ? B : A),
      },
    )
    at.takeOrders([
      waits(),
      became({ marketId: 'BUSD' }),
      news({ marketId: 'BUSD' }),
    ])
    expect(heard.map(({ id, market }) => `${market.id} ${id}`)).toEqual([
      'AUSD 1',
      'BUSD 9',
      'BUSD 1',
    ])
  })

  it('does not wait for one of ours that never had a trigger', () => {
    const { keeper: at, heard } = start({}, later)
    at.takeOrders([waits({ ownId: 'other' })])
    at.sending(out())
    at.takeOrders([became({ ownId: 'own-1' })])
    expect(heard.map(({ id }) => id)).toEqual(['1', '9'])
  })
})

describe('what an order cost, where no message says it', () => {
  const free = (id: string, more: Partial<Fill> = {}) =>
    fill(id, { fee: null, ...more })
  const asks = (...answers: Array<Array<Fill>>) => {
    const asked: Array<string> = []
    const all = start(
      {},
      {
        fills: undefined,
        fillsOf: async (_, id) => {
          asked.push(id)
          return (answers.length > 1 ? answers.shift() : answers[0]) ?? []
        },
      },
    )
    return { ...all, of: asked }
  }

  it('is asked for when it is over, and told once more', async () => {
    const {
      keeper: at,
      heard,
      of,
    } = asks([fill('x', { size: '1' }), fill('y', { size: '1', price: '11' })])
    at.takeOrders([news({ state: 'open' })])
    at.takeOrders(
      [news({ state: 'filled', filled: '2' })],
      [free('a'), free('b', { price: '11' })],
    )
    expect(heard.at(-1)).toMatchObject({ averagePrice: '10.5', fee: null })
    await until(() => heard.length > 2, 4_000)
    expect(of).toEqual(['1'])
    // The same trades under other numbers, and still counted once.
    expect(heard).toHaveLength(3)
    expect(heard[2]).toMatchObject({
      filled: '2',
      averagePrice: '10.5',
      fee: { amount: '0.02', currency: 'USD' },
    })
  })

  it('does not replace two fills with one returned twice', async () => {
    const { keeper: at, heard, of } = asks([fill('x'), fill('x')])
    at.takeOrders([news()], [free('a'), free('b', { price: '11' })])
    await until(() => of.length === 1, 4_000)
    await wait(0)
    expect(heard).toHaveLength(1)
    expect(heard.at(-1)).toMatchObject({
      state: 'filled',
      filled: '2',
      averagePrice: '10.5',
      fee: null,
    })
    at.takeFills([fill('a')])
    expect(heard.at(-1)).toMatchObject({
      filled: '2',
      fee: { amount: '0.01', currency: 'USD' },
    })
  })

  it('may be said by a second word about the same trade', () => {
    const { keeper: at, heard } = start()
    at.takeOrders(
      [news({ state: 'filled', filled: '2' })],
      [free('a', { size: '2' })],
    )
    expect(heard.at(-1)).toMatchObject({ state: 'filled', fee: null })
    at.takeFills([fill('a', { size: '2' })])
    const cost = { amount: '0.01', currency: 'USD' }
    expect(heard.at(-1)).toMatchObject({ filled: '2', fee: cost })
    // One that says less than what is known is no news.
    at.takeFills([free('a', { size: '2' })])
    expect(heard).toHaveLength(2)
    expect(heard.at(-1)?.fee).toEqual(cost)
  })

  it('updates the exact total after each partial fill, even when a trade is replaced', () => {
    const { keeper: at, heard } = start()
    at.takeOrders([news()])
    at.takeFills([free('a', { size: '0.1', price: '8' })])
    at.takeFills([fill('b', { size: '0.2', price: '10' })])
    expect(heard.at(-1)).toMatchObject({
      filled: '0.3',
      averagePrice: '9.333333333333',
    })
    const withFee = fill('a', { size: '0.3', price: '9' })
    at.takeFills([withFee, withFee])
    expect(heard.at(-1)).toMatchObject({
      filled: '0.5',
      averagePrice: '9.4',
      fee: { amount: '0.02', currency: 'USD' },
    })
    at.takeFills([fill('c', { fee: { amount: '0.1', currency: 'A' } })])
    at.takeFills([fill('d', { size: '0.5' })])
    expect(heard.at(-1)).toMatchObject({
      filled: '2',
      averagePrice: '9.85',
      state: 'filled',
      fee: null,
    })
  })

  it('is not asked for an order that bought nothing', async () => {
    const { keeper: at, of } = asks([])
    at.takeOrders([news({ state: 'cancelled' })])
    await wait(1_600)
    expect(of).toEqual([])
  })
})

describe('an order for so much money', () => {
  it('is as big as what it bought', () => {
    const { keeper: at, heard } = start()
    const order = { type: 'market', price: null, size: '0' } as const
    at.takeOrders([news({ ...order, state: 'open' })])
    at.takeOrders(
      [news({ ...order, state: 'filled' })],
      [fill('a', { size: '3' })],
    )
    expect(heard.map(({ size, state }) => [size, state])).toEqual([
      ['0', 'open'],
      ['3', 'filled'],
    ])
  })
})

describe('an order that comes back under the same id of ours', () => {
  const stop = { kind: 'stop', price: '9' } as const

  it('is what became of the one that waited', () => {
    const { keeper: at, heard } = start({}, { fills: undefined })
    at.takeOrders([news({ ownId: 'own-1', trigger: stop })])
    at.takeOrders([
      news({ id: '9', ownId: 'own-1', state: 'filled', filled: '2' }),
    ])
    expect(heard).toHaveLength(2)
    expect(heard[1]).toMatchObject({
      id: '1',
      trigger: { stop: '9' },
      state: 'filled',
    })
  })

  it('is another one when the first is over', () => {
    const { keeper: at, heard } = start({}, { fills: undefined })
    at.takeOrders([
      news({ ownId: 'own-1', trigger: stop, state: 'cancelled' }),
      news({ id: '9', ownId: 'own-1' }),
    ])
    expect(heard.map(({ id }) => id)).toEqual(['1', '9'])
  })

  it('uses the earliest matching order even when its trigger came later', () => {
    const { keeper: at, heard } = start({}, { fills: undefined })
    const ownId = 'same'
    at.takeOrders([
      news({ id: 'first', ownId }),
      news({ id: 'second', ownId, trigger: stop }),
      news({ id: 'first', ownId, trigger: stop }),
      news({ id: 'third', ownId, state: 'filled', filled: '2' }),
    ])
    expect(heard.at(-1)).toMatchObject({ id: 'first', state: 'filled' })
  })

  it('forgets the trigger with the order when the history is full', () => {
    const { keeper: at, heard } = start({}, { fills: undefined })
    at.takeOrders([news({ id: 'old', ownId: 'again', trigger: stop })])
    at.takeOrders(
      Array.from({ length: 1_000 }, (_, i) => news({ id: String(i) })),
    )
    at.takeOrders([news({ id: 'new', ownId: 'again' })])
    expect(heard.at(-1)).toMatchObject({ id: 'new', trigger: null })
  })

  it('still tells of a cancellation when every remembered order is open', () => {
    const { keeper: at, heard } = start({}, { fills: undefined })
    at.takeList(
      Array.from({ length: 1_000 }, (_, i) => news({ id: String(i) })),
    )
    at.takeOrders([news({ id: 'new', state: 'cancelled' })])
    expect(heard).toMatchObject([{ id: 'new', state: 'cancelled' }])
  })

  it('keeps an older trigger when a more recent order has finished', () => {
    const { keeper: at, heard } = start({}, { fills: undefined })
    at.takeList([
      news({ id: 'first', ownId: 'mine', trigger: stop }),
      ...Array.from({ length: 999 }, (_, i) => news({ id: String(i) })),
    ])
    at.takeOrders([
      news({ id: '7', state: 'cancelled' }),
      news({ id: 'new' }),
      news({ id: 'later', ownId: 'mine', state: 'filled', filled: '2' }),
    ])
    expect(heard.at(-1)).toMatchObject({ id: 'first', state: 'filled' })
  })

  it('joins a trigger to the oldest open order before making room', () => {
    const { keeper: at, heard } = start({}, { fills: undefined })
    at.takeList(
      Array.from({ length: 1_000 }, (_, i) =>
        news({ id: String(i), filled: i === 0 ? '1' : '0' }),
      ),
    )
    at.takeOrders([
      news({ id: 'first', nowId: '0', trigger: stop, state: 'cancelled' }),
    ])
    expect(heard).toMatchObject([
      { id: 'first', state: 'cancelled', filled: '1' },
    ])
  })
})

describe('an order placed somewhere else', () => {
  it('is looked up before it is told', async () => {
    const {
      keeper: at,
      heard,
      lookedUp,
    } = start({
      orders: [news({ trigger: { kind: 'stop', price: '9' } })],
    })
    at.takeOrders([short()])
    expect(heard).toEqual([])
    await until(() => heard.length > 0)
    expect(lookedUp).toEqual(['1'])
    expect(heard[0].trigger).toEqual({ stop: '9' })
  })

  it('is told all the same when the exchange does not know it', async () => {
    const { keeper: at, heard, lookedUp } = start()
    at.takeOrders([short()])
    await until(() => heard.length > 0, 3000)
    expect(lookedUp).toEqual(['1', '1', '1'])
    expect(heard[0].type).toBe('limit')
  })

  it('on a market that is not in the list is left out', async () => {
    const { keeper: at, heard, lookedUp } = start()
    at.takeOrders([short({ marketId: 'other' })])
    at.takeFills([fill('a', { marketId: 'other' })])
    await wait(20)
    expect([heard, lookedUp]).toEqual([[], []])
  })
})

describe('the list of open orders', () => {
  it('is no news the first time, and tells what is new after that', () => {
    const { keeper: at, heard } = start()
    at.takeList([news()])
    at.takeList([news(), news({ id: '2' })])
    expect(heard.map(({ id }) => id)).toEqual(['2'])
  })

  it('misses an order twice before it is asked about', async () => {
    const {
      keeper: at,
      lookedUp,
      states,
    } = start({
      orders: [news({ state: 'cancelled' })],
    })
    at.takeList([news()])
    at.takeList([])
    await wait(10)
    expect(lookedUp).toEqual([])
    at.takeList([])
    await until(() => states().length > 0)
    expect(states()).toEqual(['cancelled 0'])
  })

  it('is believed at once after a time without a connection', async () => {
    const { keeper: at, states } = start({
      orders: [news({ state: 'filled', filled: '2' })],
    })
    at.takeList([news()])
    at.back()
    at.takeFills([fill('a'), fill('b')], true)
    at.takeList([])
    await until(() => states().length > 0)
    expect(states()).toEqual(['filled 2'])
  })

  it('finds an order of ours whose first word was lost', async () => {
    const { keeper: at, heard } = start({
      orders: [news({ state: 'cancelled' })],
    })
    at.takeList([])
    at.sending(out())
    at.sent('1', out())
    at.back()
    at.takeList([])
    await until(() => heard.length > 0)
    expect(heard[0]).toMatchObject({ id: '1', state: 'cancelled' })
  })

  it('does not take back a trade it is too old to know of', () => {
    const { keeper: at, states } = start()
    at.takeOrders([news()])
    at.takeFills([fill('a')])
    at.takeList([news()])
    expect(states()).toEqual(['open 0', 'open 1'])
  })
})
