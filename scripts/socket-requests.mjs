// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Run market orders and cancellations through two authenticated sockets. The
// connection and every message are local. Replies arrive on the next microtask.
import assert from 'node:assert/strict'

const clientOrderId = '6d1b345e-2821-40e2-ad83-4ecb18a06876'
const at = 1798605000000

function bitvavo(id, market) {
  const order = {
    orderId: id,
    clientOrderId,
    market: market.id,
    created: at,
    updated: at + 1,
    status: 'new',
    side: 'buy',
    orderType: 'market',
    amount: '0.01000000',
    amountRemaining: '0.01000000',
    filledAmount: '0',
    filledAmountQuote: '0',
    feePaid: '0',
    feeCurrency: market.quote,
    fills: [],
  }
  return (text, action) => {
    const frame = JSON.parse(text)
    if (frame.action === 'authenticate') {
      assert(frame.signature)
      return [null, { event: 'authenticate', authenticated: true }]
    }
    const { action: method, requestId } = frame
    if (action === 'place') {
      if (
        method !== 'privateCreateOrder' ||
        frame.amount !== '0.01' ||
        frame.orderType !== 'market'
      )
        throw Error('Missing Bitvavo order')
    } else if (method !== 'privateCancelOrder' || frame.orderId !== id)
      throw Error('Missing Bitvavo cancellation')
    return [
      requestId,
      {
        action: method,
        requestId,
        response: action === 'place' ? order : { orderId: id },
      },
    ]
  }
}

function cryptoCom(order_id) {
  return (text, action) => {
    const { method, id, sig, params } = JSON.parse(text)
    if (method === 'public/auth') {
      assert(sig)
      return [null, { method, id, code: 0 }]
    }
    if (action === 'place') {
      if (
        method !== 'private/create-order' ||
        params.type !== 'MARKET' ||
        params.quantity !== '0.01'
      )
        throw Error('Missing Crypto.com order')
    } else if (
      method !== 'private/cancel-order' ||
      String(params.order_id) !== order_id
    )
      throw Error('Missing Crypto.com cancellation')
    return [
      id,
      { method, id, code: 0, result: { client_oid: clientOrderId, order_id } },
    ]
  }
}

export async function* socketOrders(load, createExchange) {
  for (const venue of ['bitvavo', 'cryptocom']) {
    const file = (await load('exchanges/' + venue))[venue]
    const bv = venue === 'bitvavo'
    const id = bv ? '80b5f04d-21fc-4ebe-9c5f-6d34f78ee477' : '5755600460'
    const market = {
      id: bv ? 'BTC-EUR' : 'BTC_USD',
      base: 'BTC',
      quote: bv ? 'EUR' : 'USD',
      kind: 'spot',
      open: true,
      price: { step: bv ? '1' : '0.01' },
      size: { step: bv ? '0.00000001' : '0.00001' },
      contractSize: 1,
    }
    const key = {
      apiKey: 'a1'.repeat(32),
      secret: 'an example for offline timing',
    }
    const order = {
      clientOrderId,
      market,
      mode: 'live',
      type: 'market',
      side: 'buy',
      size: { coins: '0.01' },
    }
    const by = { id }
    const reply = bv ? bitvavo(id, market) : cryptoCom(id)
    for (const action of ['place', 'cancel']) {
      let opened = 0,
        authenticated = 0,
        closed = 0,
        calls = 0,
        previous = 0
      const exchange = createExchange(file, {
        markets: { from: file.rest({}), at: Date.now(), list: [market] },
        network: {
          isWebPage: false,
          async fetch() {
            throw Error('This benchmark never makes an HTTP request')
          },
          async connect(_, events) {
            opened++
            return {
              close() {
                closed++
              },
              send(text) {
                const [number, answer] = reply(text, action)
                if (number === null) authenticated++
                else {
                  if (!(number > previous))
                    throw Error('Expected a new request number')
                  previous = number
                  calls++
                }
                const message = JSON.stringify(answer)
                queueMicrotask(() => events.onMessage(message))
              },
            }
          },
        },
      })
      try {
        const account = exchange.connect({ key })
        const request =
          action === 'place'
            ? () => account.placeOrder(order)
            : () => account.cancelOrder(market, by)
        const first = await request()
        assert.equal(first.state, action === 'place' ? 'accepted' : 'cancelled')
        if (action === 'place') assert.equal(first.id, id)
        assert.equal(calls, 1)
        yield { history: first }
        yield {
          name: venue + ' ' + action + ' on an open socket',
          count: 128,
          async run(n) {
            let ok = 0
            const before = calls
            for (let i = 0; i < n; i++) {
              const answer = await request()
              if (answer.state === first.state && answer.id === first.id) ok++
            }
            assert.equal(ok, n)
            assert.equal(calls - before, n)
            assert.equal(opened, 1)
            assert.equal(authenticated, 1)
            return n
          },
        }
      } finally {
        exchange.close()
        assert.equal(closed, opened)
      }
    }
  }
}
