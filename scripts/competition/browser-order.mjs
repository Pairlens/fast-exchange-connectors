// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Execute each bundled factory without network access and validate the
// outgoing order before the reply is returned to the calling client.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const key = {
  apiKey: 'offline',
  secret: 'offline-example',
  passphrase: 'example',
}
const clientOrderId = 'order123'
const order = {
  symbol: 'BTCUSDT',
  side: 'BUY',
  type: 'MARKET',
  quantity: '0.012',
  newOrderRespType: 'RESULT',
  newClientOrderId: clientOrderId,
}
const frame = (venue) =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../src/__tests__/frames/' + venue + '-reads.json',
        import.meta.url,
      ),
    ),
  )
const markets = { binance: frame('binance').markets, okx: frame('okx').spot }

export function verifyOrder(venue, url, init) {
  assert.ok(venue === 'binance' || venue === 'okx')
  const { pathname, search } = new URL(url)
  const { method, body } = init
  const headers = new Headers(init.headers)
  assert.equal(method, 'POST')
  const hmac = createHmac('sha256', key.secret)
  if (venue === 'okx') {
    assert.equal(pathname, '/api/v5/trade/order')
    assert.equal(headers.get('ok-access-key'), key.apiKey)
    assert.equal(headers.get('ok-access-passphrase'), key.passphrase)
    const time = headers.get('ok-access-timestamp')
    assert.ok(Number.isFinite(Date.parse(time)))
    assert.equal(
      headers.get('ok-access-sign'),
      hmac.update(time + method + pathname + search + body).digest('base64'),
    )
    const fields = JSON.parse(body)
    for (const [k, v] of Object.entries({
      instId: 'BTC-USDT',
      tdMode: 'cash',
      side: 'buy',
      ordType: 'market',
      clOrdId: clientOrderId,
      sz: '0.012',
      tgtCcy: 'base_ccy',
    }))
      assert.equal(fields[k], v, k)
    return {
      code: '0',
      msg: '',
      data: [{ ordId: '123', clOrdId: clientOrderId, sCode: '0', sMsg: '' }],
    }
  }
  assert.equal(pathname, '/api/v3/order')
  assert.equal(headers.get('x-mbx-apikey'), key.apiKey)
  const parts = (body || search.slice(1)).split('&signature=')
  assert.equal(parts.length, 2)
  const [message, tag] = parts
  assert.match(tag, /^[0-9a-f]{64}$/)
  assert.equal(tag, hmac.update(message).digest('hex'))
  const query = new URLSearchParams(message)
  assert.ok(Number(query.get('timestamp')) > 0)
  assert.equal(new Set(query.keys()).size, query.size)
  for (const [k, v] of Object.entries(order)) assert.equal(query.get(k), v, k)
  return {
    symbol: order.symbol,
    orderId: 123,
    clientOrderId,
    orderListId: -1,
    transactTime: 1798570800000,
    price: '0',
    origQty: '0.012',
    executedQty: '0.012',
    cummulativeQuoteQty: '576',
    status: 'FILLED',
    timeInForce: 'GTC',
    type: 'MARKET',
    side: 'BUY',
  }
}

export async function check(client, venue, source) {
  let requests = 0
  const fetch = async (url, init = {}) => {
    const route = new URL(url).pathname
    if (
      route ===
      (venue === 'okx' ? '/api/v5/public/instruments' : '/api/v3/exchangeInfo')
    )
      return Response.json(markets[venue])
    requests++
    return Response.json(verifyOrder(venue, url, init))
  }
  const context = vm.createContext({
    crypto: globalThis.crypto,
    URL,
    URLSearchParams,
    fetch,
    Headers,
    Response,
    Request,
    WebSocket: class {
      constructor() {
        throw Error('Unexpected socket')
      }
    },
    DOMException,
    AbortController,
    AbortSignal,
    TextEncoder,
    TextDecoder,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    btoa,
    atob,
    queueMicrotask,
    performance,
  })
  vm.runInContext(
    'globalThis.window=globalThis;globalThis.self=globalThis',
    context,
  )
  const module = new vm.SourceTextModule(source, { context })
  await module.link(() => {
    throw Error('Missing import')
  })
  await module.evaluate()
  const create = module.namespace[venue === 'binance' ? 'create' : 'createOkx']
  assert.equal(typeof create, 'function')
  if (client === 'binance-api-node') {
    const api = create({ apiKey: key.apiKey, apiSecret: key.secret })
    assert.equal((await api.order({ ...order })).orderId, 123)
  } else if (client === 'ccxt') {
    // CCXT identifies options and market metadata by their realm's Object prototype.
    const parse = vm.runInContext('JSON.parse', context)
    const local = (o) => parse(JSON.stringify(o))
    const okx = venue === 'okx'
    const api = create(
      local({
        apiKey: key.apiKey,
        secret: key.secret,
        password: key.passphrase,
        enableRateLimit: false,
        options: okx
          ? { createOrder: 'privatePostTradeOrder' }
          : {
              recvWindow: 5000,
              crossMarginPairsData: [],
              isolatedMarginPairsData: [],
            },
      }),
    )
    try {
      api.fetchImplementation = fetch
      api.setMarkets([
        api.parseMarket(
          local(okx ? markets.okx.data[0] : markets.binance.symbols[0]),
        ),
      ])
      const params = okx
        ? { clientOrderId }
        : { clientOrderId, newOrderRespType: 'RESULT' }
      const result = await api.createOrder(
        'BTC/USDT',
        'market',
        'buy',
        0.012,
        undefined,
        local(params),
      )
      assert.equal(result.id, '123')
    } finally {
      await api.close()
    }
  } else {
    const api = create({
      kinds: ['spot'],
      network: {
        fetch,
        connect() {
          throw Error('Unexpected socket')
        },
      },
    })
    try {
      const account = api.connect({
        key: venue === 'okx' ? key : { apiKey: key.apiKey, secret: key.secret },
      })
      const result = await account.placeOrder({
        market: { base: 'BTC', quote: 'USDT' },
        mode: 'live',
        type: 'market',
        side: 'buy',
        size: { coins: '0.012' },
        clientOrderId,
      })
      assert.equal(result.state, 'accepted', result.error?.message)
      assert.equal(result.id, '123')
    } finally {
      api.close()
    }
  }
  assert.equal(requests, 1)
}
