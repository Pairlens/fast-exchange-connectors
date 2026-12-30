// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'bun:test'
import { createExchange } from '../core/exchange'
import { fitId } from '../core/own-id'
import { okx } from '../exchanges/okx'
import { EVERY } from './every-exchange'
import { FakeNet, keptList } from './pretend'
import type { Market, Order } from '../types'

/** What people call their orders. */
const IDS = [
  '1',
  'order-1',
  'grid 7, level 12, buy',
  'Ünïcode → 🚀',
  '6d1b345e-2821-40e2-ad83-4ecb18a06876',
  '6D1B345E-2821-40E2-AD83-4ECB18A06876',
  '6d1b345e282140e2ad834ecb18a06876',
  'x-other-app-1',
  't-1',
  'a'.repeat(28),
  'a'.repeat(29),
  'a'.repeat(200),
]
/** Two of a kind, with all that differs at the end. */
const LONG = Array.from(
  { length: 50 },
  (_, at) => `rebalance-2026-12-30-btc-usdt-account-main-${at}`,
)

describe('our id for an order', () => {
  for (const { file, account, broker } of EVERY) {
    for (const mark of broker ? [null, broker] : [null]) {
      const own = (id: string) => account.ownId(id, mark)
      it(`stays the same at ${file.name}${mark ? ', with a mark' : ''}`, () => {
        for (const id of [...IDS, ...LONG]) {
          expect(own(id)).toBe(own(id))
          // An order comes back under this one, and is looked for by it.
          expect(own(own(id))).toBe(own(id))
        }
      })

      it(`is another one for every order at ${file.name}${mark ? ', with a mark' : ''}`, () => {
        const of = [...IDS.filter((id) => !/^6d/i.test(id)), ...LONG]
        expect(new Set(of.map(own)).size).toBe(of.length)
      })
    }
  }

  it('stays as it is when it fits, and is never cut when not', () => {
    const fits = /^[a-z]{1,8}$/
    expect(fitId('short', fits)).toBe('short')
    expect(fitId('longer-than-that', fits)).toMatch(/^[0-9a-f]{32}$/)
    expect(fitId('longer-than-that', fits, 8)).toMatch(/^[0-9a-f]{8}$/)
  })
})

describe('an order is told by what its app calls it', () => {
  const btc: Market = {
    id: 'BTC-USDT',
    kind: 'spot',
    base: 'BTC',
    quote: 'USDT',
    open: true,
    price: { step: '0.1' },
    size: { step: '0.00000001' },
    contractSize: 1,
  }
  const order: Order = {
    clientOrderId: 'grid 7, level 12',
    mode: 'live',
    market: btc,
    side: 'buy',
    type: 'limit',
    price: '48000',
    size: { coins: '0.01' },
  }
  const start = () => {
    const net = new FakeNet()
    const exchange = createExchange(okx, {
      network: net.network,
      markets: keptList(okx, [btc]),
    })
    const key = { apiKey: 'k', secret: 's', passphrase: 'p' }
    return { net, exchange, account: exchange.connect({ key }) }
  }
  const said = (...data: Array<object>) => ({ code: '0', msg: '', data })
  const row = (clOrdId: string) => ({
    instId: btc.id,
    ordId: '77',
    clOrdId,
    side: 'buy',
    ordType: 'limit',
    px: '48000',
    sz: '0.01',
    accFillSz: '0',
    state: 'live',
    cTime: '1',
    uTime: '1',
    fee: '0',
    feeCcy: 'BTC',
  })

  it('also when the exchange takes only letters and digits', async () => {
    const { net, exchange, account } = start()
    net.answer('/trade/order ', said({ ordId: '77', sCode: '0' }))
    await account.placeOrder(order)
    const { clOrdId } = JSON.parse(net.sent.at(-1)!.body)
    expect(clOrdId).toMatch(/^[0-9a-f]{32}$/)
    net
      .answer('/orders-pending', said(row(clOrdId)))
      .answer('/orders-algo-pending', said())
    const [mine] = await account.openOrders()
    expect(mine).toMatchObject({ id: '77', clientOrderId: 'grid 7, level 12' })
    exchange.close()
  })

  it('and is cancelled by it', async () => {
    const { net, exchange, account } = start()
    net
      .answer('/trade/order ', said({ ordId: '77', sCode: '0' }))
      .answer('/trade/cancel-order', said({ ordId: '77', sCode: '0' }))
    await account.placeOrder(order)
    const { clientOrderId } = order
    expect(await account.cancelOrder(btc, { clientOrderId })).toEqual({
      state: 'cancelled',
    })
    expect(JSON.parse(net.sent.at(-1)!.body)).toMatchObject({ ordId: '77' })
    exchange.close()
  })

  it('and somebody who has not placed it finds it by asking', async () => {
    const { net, exchange, account } = start()
    net
      .answer('/trade/order?', said(row('whatever')))
      .answer('/trade/cancel-order', said({ ordId: '77', sCode: '0' }))
    const { clientOrderId } = order
    expect(await account.cancelOrder(btc, { clientOrderId })).toEqual({
      state: 'cancelled',
    })
    expect(net.sent[0].url).toContain('clOrdId=')
    expect(JSON.parse(net.sent.at(-1)!.body)).toMatchObject({ ordId: '77' })
    exchange.close()
  })
})
