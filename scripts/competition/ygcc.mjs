// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { requireVersion } from './versions.mjs'

// YGCC uses global fetch. Install its transport only for its own blocks.
// Other clients have explicit transports and cannot fall back to this one.
export function selectTransport(client) {
  globalThis.fetch = client.fetch ?? offline
}

async function offline() {
  throw Error('Unexpected HTTP transport.')
}

export async function ygcc(
  root,
  wire,
  markets,
  { apiKey, secret },
  clientId,
  orderId,
) {
  requireVersion(root, '@ygcc/ygcc', '2.9.1')
  const { Binance } = createRequire(resolve(root, 'package.json'))('@ygcc/ygcc')
  const api = new Binance({ apiKey, secret, enableRateLimit: false })
  const symbol = 'BTCUSDT'
  const text = JSON.stringify({ ...markets, symbols: [markets.symbols[0]] })
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.binance.com/api/v3/exchangeInfo')
    assert.equal(init.method, 'GET')
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => text,
    }
  }
  try {
    const loaded = await api.loadMarkets()
    assert.equal(loaded[symbol].active, true)
  } finally {
    globalThis.fetch = offline
  }
  // The CPU fixture reuses one ID and parameter object for every client.
  // Latency and memory runs receive a fresh client ID with each order.
  const fixed =
    clientId === undefined
      ? undefined
      : {
          newOrderRespType: 'RESULT',
          newClientOrderId: clientId,
        }
  return {
    wire,
    fetch: wire.fetch,
    market: (newClientOrderId) =>
      api.createOrder(
        symbol,
        'MARKET',
        'BUY',
        0.012,
        undefined,
        fixed ?? {
          newOrderRespType: 'RESULT',
          newClientOrderId,
        },
      ),
    limit: (newClientOrderId) =>
      api.createOrder(
        symbol,
        'LIMIT',
        'SELL',
        0.012,
        49000,
        fixed ?? {
          newOrderRespType: 'RESULT',
          newClientOrderId,
        },
      ),
    cancel: (_, id = orderId) => api.cancelOrder(id, symbol),
    close() {
      globalThis.fetch = offline
    },
  }
}
