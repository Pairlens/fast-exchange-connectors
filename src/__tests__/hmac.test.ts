// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import { expect, it } from 'bun:test'
import { forgetKey, hmacSha256, signSha256 } from '../core/hmac'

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
