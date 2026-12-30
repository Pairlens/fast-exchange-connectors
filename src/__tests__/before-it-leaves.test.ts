// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** What is said about a key and an order before anything goes out. */
import { describe, expect, it } from 'bun:test'
import { createExchange } from '../core/exchange'
import { okx } from '../exchanges/okx'
import { EVERY } from './every-exchange'
import { FakeNet, keptList } from './pretend'
import type { Key, Market, Order } from '../types'

const btc: Market = {
  id: 'BTC-USDT',
  kind: 'spot',
  base: 'BTC',
  quote: 'USDT',
  open: true,
  price: { step: '0.1' },
  size: { step: '0.00000001', min: '0.00001' },
  contractSize: 1,
}
const order: Order = {
  clientOrderId: 'one',
  mode: 'live',
  market: { base: 'BTC', quote: 'USDT' },
  side: 'buy',
  type: 'limit',
  price: '48000',
  size: { coins: '0.01' },
}
const good = { apiKey: 'k', secret: 's', passphrase: 'p' }

function start(key: Key = good) {
  const net = new FakeNet()
  const exchange = createExchange(okx, {
    network: net.network,
    markets: keptList(okx, [btc]),
  })
  const account = exchange.connect({ key })
  const end = () => {
    account.close()
    exchange.close()
  }
  return { net, account, end }
}

describe('an order that is only looked over', () => {
  const say = async (change: Partial<Order>) => {
    const { net, account, end } = start()
    const sentence = await account.checkOrder({ ...order, ...change } as Order)
    expect(net.asked).toEqual([])
    end()
    return sentence
  }

  it('gets no sentence when it could leave', async () => {
    expect(await say({})).toBeNull()
  })

  it('gets one that says what is wrong, and nothing goes out', async () => {
    expect(await say({ price: '48000.05' })).toContain('0.1')
    expect(await say({ size: { coins: '0.000000001' } })).toContain(
      '0.00000001',
    )
    expect(await say({ mode: 'paper' })).toContain('paper')
    expect(await say({ clientOrderId: '' })).toContain('id')
    expect(await say({ market: { base: 'NEW', quote: 'USDT' } })).toContain(
      'NEW',
    )
  })

  it('gets none for a size that is for the exchange to refuse', async () => {
    expect(await say({ size: { coins: '0.000001' } })).toBeNull()
  })

  it('gets the sentence it would be refused with', async () => {
    const { account, end } = start()
    const wrong = { ...order, price: '48000.05' }
    const answer = await account.placeOrder(wrong)
    expect(answer.state).toBe('refused')
    if (answer.state !== 'refused') return
    expect(await account.checkOrder(wrong)).toBe(answer.error.message)
    end()
  })
})

describe('a key with a character that no header takes', () => {
  // Pasted from a chat that makes quotes nicer, or cut off by a web page.
  it.each(['k…', '“k”', 'k\n'])('is told as one: %p', async (apiKey) => {
    const { net, account, end } = start({ ...good, apiKey })
    const answer = await account.placeOrder(order)
    // Never `unknown`: the order did not go anywhere.
    expect(answer.state).toBe('refused')
    if (answer.state !== 'refused') return
    expect(answer.error).toMatchObject({ kind: 'key', unsent: true })
    expect(answer.error.message).not.toContain(apiKey)
    expect(net.asked).toEqual([])
    end()
  })
})

describe('a key with words missing', () => {
  for (const { file, account, key } of EVERY) {
    it(`is refused by name at ${file.name}`, () => {
      const exchange = createExchange(file, { network: new FakeNet().network })
      const words = Object.keys(key)
      for (const word of account.keyFields) {
        const cut = { ...key, [word]: '' }
        let error: unknown
        try {
          exchange.connect({ key: cut }).close()
        } catch (thrown) {
          error = thrown
        }
        expect(error).toMatchObject({ kind: 'key', exchange: file.id })
        for (const each of words) {
          const secret = (key as Record<string, string>)[each]
          expect(String(error)).not.toContain(secret)
        }
      }
      exchange.close()
    })
  }
})
