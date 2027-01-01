// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
function install({ markets, count, branch }) {
  const apiKey = 'offline'
  const secret = 'offline-example'
  let run, end
  const symbol = 'BTCUSDT'
  const market = { base: 'BTC', quote: 'USDT' }
  const base = { market, mode: 'live', size: { coins: '0.012' } }
  const fast = {
    market: { ...base, type: 'market', side: 'buy' },
    limit: { ...base, type: 'limit', side: 'sell', price: '49000' },
  }
  const standard = {
    symbol,
    quantity: 0.012,
    newOrderRespType: 'RESULT',
    recvWindow: 5000,
  }
  const single = {
    market: { ...standard, type: 'MARKET', side: 'BUY' },
    limit: {
      ...standard,
      type: 'LIMIT',
      side: 'SELL',
      price: 49000,
      timeInForce: 'GTC',
    },
  }
  const samples = Array.from({ length: count }, () => ({
    url: null,
    init: null,
  }))
  const header = { forEach() {}, has: () => false, get: () => null }
  const replies = Array.from({ length: count }, () => ({
    status: 200,
    ok: true,
    statusText: 'OK',
    headers: header,
    async text() {
      return this.message
    },
  }))
  let calls = 0
  globalThis.fetch = async (url, init) => {
    if (url.includes('/api/v3/exchangeInfo')) return Response.json(markets)
    const i = calls++
    samples[i].url = url
    samples[i].init = init
    return replies[i]
  }
  window.load = async () => {
    if (!isSecureContext || !crypto.subtle)
      throw Error('Secure context required')
    const { create } = await import('/client.js')
    if (branch) {
      const api = create({
        kinds: ['spot'],
        network: {
          fetch: globalThis.fetch,
          connect() {
            throw Error('Unexpected socket')
          },
        },
      })
      const account = api.connect({ key: { apiKey, secret } })
      run = (job, id, cid) =>
        job === 'cancel'
          ? account.cancelOrder(market, { id: String(id) })
          : account.placeOrder({ ...fast[job], clientOrderId: cid })
      end = () => api.close()
    } else {
      const api = create({ apiKey, apiSecret: secret })
      run = (job, id, cid) =>
        job === 'cancel'
          ? api.cancelOrder({ symbol, recvWindow: 5000, orderId: id })
          : api.order({ ...single[job], newClientOrderId: cid })
      end = () => {}
    }
  }
  let job, baseId
  const cid = (n) => 'web-order-' + n
  window.prepare = ([name, start]) => {
    job = name
    baseId = start
    calls = 0
    const buy = job === 'market'
    for (let i = 0; i < count; i++) {
      const orderId = baseId + i
      replies[i].message = JSON.stringify({
        symbol,
        orderId,
        clientOrderId: cid(orderId),
        orderListId: -1,
        transactTime: 1798570800000,
        price: buy ? '0' : '49000',
        origQty: '0.012',
        executedQty: buy ? '0.012' : '0',
        cummulativeQuoteQty: buy ? '576' : '0',
        status: buy ? 'FILLED' : job === 'cancel' ? 'CANCELED' : 'NEW',
        timeInForce: 'GTC',
        type: buy ? 'MARKET' : 'LIMIT',
        side: buy ? 'BUY' : 'SELL',
      })
    }
  }
  window.sample = async () => {
    const start = Date.now(),
      tick = performance.now()
    const cancel = job === 'cancel'
    for (let i = 0; i < count; i++) {
      const id = baseId + i
      const result = await run(job, id, cid(id))
      if (calls !== i + 1) throw Error('Unexpected call count ' + calls)
      if (branch) {
        if (
          result.state !== (cancel ? 'cancelled' : 'accepted') ||
          (!cancel && result.id !== String(id))
        )
          throw Error(JSON.stringify(result))
      } else if (
        result.orderId !== id ||
        result.clientOrderId !== cid(id) ||
        result.status !==
          (cancel ? 'CANCELED' : job === 'market' ? 'FILLED' : 'NEW')
      )
        throw Error('Invalid reply')
    }
    return [start, Date.now(), performance.now() - tick]
  }
  window.exportWires = () =>
    samples.map((sample, i) => {
      const { url, init } = sample
      sample.url = sample.init = replies[i].message = null
      return [
        url,
        init.method,
        new Headers(init.headers).get('x-mbx-apikey'),
        init.body || '',
      ]
    })
  window.shutdown = () => end()
}
