// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import { expect, it, spyOn } from 'bun:test'
import { hmac } from '@noble/hashes/hmac.js'
import { createExchange } from '../core/exchange'
import {
  base64,
  base64url,
  forgetKey,
  hex,
  hmacSha256,
  signSha256,
} from '../core/hmac'
import { FakeNet, pretend, pretendAccount } from './pretend'
import type { Balance } from '../types'

it('writes every byte as two lowercase hex digits, including on older browsers', () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i)
  for (const bytes of [all, all.subarray(5, 37), new Uint8Array()]) {
    const expected = Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
    expect(hex(bytes)).toBe(expected)
    Object.defineProperty(bytes, 'toHex', { value: undefined })
    expect(hex(bytes)).toBe(expected)
  }
})

it('keeps Base64 padding for signatures and drops it for tokens', () => {
  const all = Uint8Array.from({ length: 270 }, (_, i) => (i + 251) % 256)
  for (const n of [0, 1, 2, 3, 32, 64, 256]) {
    const bytes = all.subarray(1, n + 1)
    const expected = Buffer.from(bytes)
    for (const native of [true, false]) {
      if (!native)
        Object.defineProperty(bytes, 'toBase64', { value: undefined })
      expect(base64(bytes)).toBe(expected.toString('base64'))
      expect(base64url(bytes)).toBe(expected.toString('base64url'))
    }
  }
})

it('signs each message exactly as a fresh key would, including after a change of key', () => {
  const first = { secret: 'example' }
  const second = { secret: 'test'.repeat(32) }
  const message = '0123POST/example?value=0.0100'
  const original = signSha256(first, message)
  for (const key of [second, first, second, first]) {
    for (const text of ['', message, 'text with €', 'a'.repeat(257)])
      expect(signSha256(key, text)).toEqual(hmacSha256(key.secret, text))
  }
  expect(original).toEqual(hmacSha256('example', message))
  first.secret = 'another example'
  expect(signSha256(first, message)).toEqual(hmacSha256(first.secret, message))
  forgetKey(first)
  forgetKey(first)
  expect(signSha256(first, message)).toEqual(hmacSha256(first.secret, message))
  expect(signSha256(second, message)).toEqual(
    hmacSha256(second.secret, message),
  )
})

it('retires a key even if a pending request signs after the account closes', async () => {
  const key = { secret: 'example' }
  const net = new FakeNet().answer('/money', [])
  const account = pretendAccount({
    keyFields: ['secret'],
    balances: () => ({
      asks: [{ to: '/money', signed: true, read: (answer) => answer }],
      read: ([answer]: [Array<Balance>]) => answer,
    }),
    sign: ({ to }, key) => ({
      to,
      headers: { Signed: hex(signSha256(key, to)) },
    }),
  })
  const exchange = createExchange(pretend({ account }), {
    network: net.network,
  })
  const prepare = spyOn(hmac, 'create')
  try {
    const mine = exchange.connect({ key })
    const pending = mine.balances()
    // The request is still waiting for its turn in the budget.
    expect(prepare).not.toHaveBeenCalled()
    mine.close()
    expect(await pending).toEqual([])
    expect(prepare).toHaveBeenCalledTimes(1)
    signSha256(key, 'another account')
    expect(prepare).toHaveBeenCalledTimes(2)
  } finally {
    prepare.mockRestore()
    exchange.close()
    forgetKey(key)
  }
})
