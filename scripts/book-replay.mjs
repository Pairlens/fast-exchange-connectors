// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Exercise the live prices imports using the messages in the exchange tests.
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'

// Each recording starts with a snapshot. Checksums, acknowledgments and
// heartbeats can make the number of views smaller than the number of frames.
const recordings = [
  // Exchange, market ID, base, quote, expected deliveries, exchange details.
  ['bitfinex', 'tBTCUSD', 'BTC', 'USD', 53],
  ['bitget', 'ETHBTC', 'ETH', 'BTC', 24],
  ['bybit', 'BTCUSDT', 'BTC', 'USDT', 16],
  ['coinbase', 'XSGD-USDC', 'XSGD', 'USDC', 17],
  ['cryptocom', 'SOL_USD', 'SOL', 'USD', 23],
  ['gate', 'BONK_USD', 'BONK', 'USD', 4],
  ['htx', 'btcusdc', 'BTC', 'USDC', 36, { name: 'BTC-USDC' }],
  ['hyperliquid', 'kPEPE', 'kPEPE', 'USD', 48],
  ['kraken', 'BTC/USD', 'BTC', 'USD', 31, { pricePlaces: 1, sizePlaces: 8 }],
  ['okx', 'HANMI-USDT-SWAP', 'HANMI', 'USDT', 40],
]

function messages(name, data) {
  if (name === 'bybit') data = data.spot.frames
  else if (name === 'kraken') data = data.btc
  else if (name === 'okx') data = data.filter((f) => f.arg.channel === 'books')
  else data = data.frames ?? data
  return data.map((frame) => {
    const text = JSON.stringify(frame)
    // The HTX fixtures were saved as JSON after unpacking.
    return name === 'htx' ? Uint8Array.from(gzipSync(text)).buffer : text
  })
}

export async function* replayBooks(load, frames, createExchange) {
  for (const [name, id, base, quote, views, own] of recordings) {
    const prices = (await load('exchanges/' + name))[name + 'Prices']
    const texts = messages(name, frames(name + '-book'))
    const market = {
      id,
      base,
      quote,
      own,
      kind: name === 'hyperliquid' || name === 'okx' ? 'perp' : 'spot',
      open: true,
      contractSize: 1,
      price: {},
      size: { step: '1' },
    }
    const joined = Promise.withResolvers()
    const errors = []
    let receive, hello
    const exchange = createExchange(prices, {
      onError: (error) => errors.push(error),
      network: {
        fetch: async () => {
          throw Error('Unexpected public request')
        },
        connect: async (_, events) => {
          receive = events.onMessage
          if (name === 'bitfinex') {
            const { info, conf } = frames('bitfinex-streams')
            hello = setTimeout(() => {
              receive(JSON.stringify(info))
              receive(JSON.stringify(conf))
            }, 0)
          }
          return {
            send: (text) => {
              if (name !== 'bitfinex' || JSON.parse(text).event === 'subscribe')
                joined.resolve()
            },
            close: () => {},
          }
        },
      },
    })
    const timer = setTimeout(
      () => joined.reject(Error(name + ' did not subscribe')),
      5000,
    )
    try {
      let history = []
      let at = 0
      let heard = 0
      exchange.watchBook(
        market,
        (book) => {
          heard++
          // A missing timestamp uses the local clock. Compare the levels and
          // the frame at which they reached the listener.
          if (history) history.push(structuredClone([at, book.bids, book.asks]))
        },
        (state) => {
          if (state.is === 'refused' || state.is === 'waiting')
            errors.push(state)
        },
      )
      await joined.promise
      clearTimeout(timer)
      for (; at < texts.length; at++) receive(texts[at])
      assert.deepEqual(errors, [], name)
      assert.equal(heard, views, name)
      yield { history }
      history = null
      // Always finish a recording, so each sample starts on the same frame.
      const repeats = 20
      yield {
        name: name + ' book frame to listener',
        count: texts.length * repeats,
        run: () => {
          heard = 0
          for (let i = 0; i < repeats; i++)
            for (const text of texts) receive(text)
          assert.equal(heard, views * repeats, name)
          assert.equal(errors.length, 0, name)
          return heard
        },
      }
    } finally {
      clearTimeout(timer)
      clearTimeout(hello)
      exchange.close()
    }
  }
}
