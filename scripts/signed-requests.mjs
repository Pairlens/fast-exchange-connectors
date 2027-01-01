// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Kraken and Bitfinex serialize signed reads. Measure the whole round trip
// through that queue and the order paths with a strictly in-memory network.
import assert from 'node:assert/strict'

const clientOrderId = '6d1b345e-2821-40e2-ad83-4ecb18a06876'
const krakenId = 'OUF4EM-FRGI2-MQMWZD'
const bitfinexId = 1747566428
const spot = {
  base: 'BTC',
  quote: 'USD',
  kind: 'spot',
  open: true,
  contractSize: 1,
}

const markets = {
  kraken: {
    ...spot,
    id: 'BTC/USD',
    price: { step: '0.1' },
    size: { step: '0.00000001', min: '0.00006', minWorth: '0.5' },
    own: { altname: 'XBTUSD', pricePlaces: 1, sizePlaces: 8 },
  },
  bitfinex: {
    ...spot,
    id: 'tBTCUSD',
    price: { figures: 5, decimals: 8, wholeToo: true },
    size: { step: '0.00000001', min: '0.00004', max: '2000.0' },
  },
}

function replies(venue, file) {
  if (venue === 'kraken')
    return {
      place: ['AddOrder', { error: [], result: { txid: [krakenId] } }],
      cancel: ['CancelOrder', { error: [], result: { count: 1 } }],
      balances: [
        'BalanceEx',
        {
          error: [],
          result: { ZUSD: { balance: '20.00', hold_trade: '7.50' } },
        },
      ],
    }
  const at = 1798605000000
  const cid = Number(file.account.ownId(clientOrderId, null))
  // The positions of the fields match the account tests.
  const order = [
    ...[bitfinexId, null, cid, 'tBTCUSD', at, at + 5, 0.01, 0.01],
    ...['EXCHANGE MARKET', null, null, null, 0, 'ACTIVE', null, null],
    ...[49_000, 0, 0, 0, null, null, null, 0, 0],
    ...[null, null, null, 'API>BFX', null, null, null],
  ]
  const notice = (what, rows) => [
    at,
    what,
    null,
    null,
    rows,
    null,
    'SUCCESS',
    '',
  ]
  return {
    place: ['submit', notice('on-req', [order])],
    cancel: ['cancel', notice('oc-req', order)],
    balances: ['wallets', [['exchange', 'USD', 20, 0, 12.5]]],
  }
}

export async function* signedRequests(load, createExchange, fresh = false) {
  for (const venue of ['kraken', 'bitfinex']) {
    const file = (await load('exchanges/' + venue))[venue]
    const market = markets[venue]
    const kraken = venue === 'kraken'
    const id = kraken ? krakenId : String(bitfinexId)
    const signature = kraken ? 'API-Sign' : 'bfx-signature'
    const order = {
      clientOrderId,
      market,
      mode: 'live',
      type: 'market',
      side: 'buy',
      size: { coins: '0.01' },
    }
    for (const [action, [command, data]] of Object.entries(
      replies(venue, file),
    )) {
      const ending = '/' + command
      const body = JSON.stringify(data)
      const reply = { ok: true, status: 200, text: async () => body }
      let calls = 0
      // Only local work is timed. Allow the full burst without a budget wait.
      const budget = { weight: 1e9, perMs: 1000, refills: file.budget.refills }
      const exchange = createExchange(
        { ...file, budget },
        {
          markets: { from: file.rest({}), at: Date.now(), list: [market] },
          network: {
            isWebPage: false,
            async fetch(url, init) {
              if (!url.endsWith(ending) || !init.headers[signature])
                throw Error('Expected a signed request for ' + command)
              calls++
              return reply
            },
            connect() {
              throw Error('This benchmark never opens a socket')
            },
          },
        },
      )
      try {
        const key = {
          apiKey: 'example',
          secret: btoa('an example for offline timing'),
        }
        const by = { id }
        const request =
          action === 'place'
            ? (account) => account.placeOrder(order)
            : action === 'cancel'
              ? (account) => account.cancelOrder(market, by)
              : (account) => account.balances()
        // Keep the exchange and its markets, even for the first request
        // on a new account. No signing state can pass between fresh keys.
        const ask = fresh
          ? async () => {
              const account = exchange.connect({ key: { ...key } })
              try {
                return await request(account)
              } finally {
                account.close()
              }
            }
          : request.bind(null, exchange.connect({ key }))
        const first = await ask()
        if (action === 'balances') {
          assert.deepEqual(first, [
            { currency: 'USD', total: '20', available: '12.5' },
          ])
        } else if (action === 'place') {
          assert.equal(first.state, 'accepted')
          assert.equal(first.id, id)
        } else {
          assert.equal(first.state, 'cancelled')
        }
        assert.equal(calls, 1)
        yield { history: first }
        yield {
          name: venue + ' ' + action + (fresh ? ' on a new account' : ''),
          count: 80,
          async run(count) {
            const before = calls
            let ok = 0
            for (let i = 0; i < count; i++) {
              const answer = await ask()
              if (
                action === 'balances'
                  ? answer.length === 1
                  : answer.state === first.state
              )
                ok++
            }
            assert.equal(ok, count)
            assert.equal(calls - before, count)
            return count
          },
        }
      } finally {
        exchange.close()
      }
    }
  }
}
