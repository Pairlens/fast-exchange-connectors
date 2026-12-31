// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import { expect, it, spyOn } from 'bun:test'
import { hmac } from '@noble/hashes/hmac.js'
import { createExchange } from '../core/exchange'
import { forgetKey, hex, hmacSha256, signSha256 } from '../core/hmac'
import { FakeNet, pretend, pretendAccount } from './pretend'
import type { Balance } from '../types'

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
