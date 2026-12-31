// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import { expect, it } from 'bun:test'
import { fields, query } from '../core/query'
import { get as bybit } from '../exchanges/bybit-shared'

it('preserves order and exact values, escaping only the values', () => {
  const values = {
    symbol: 'X/€ +',
    missing: undefined,
    price: '1.0000',
    cursor: 'a,b%2C&c=2',
    amount: 0,
    reduceOnly: false,
    empty: '',
  }
  expect(fields(values)).toBe(
    'symbol=X%2F%E2%82%AC%20%2B&price=1.0000&cursor=a%2Cb%252C%26c%3D2&amount=0&reduceOnly=false&empty=',
  )
  expect(query('/test', { missing: undefined })).toBe('/test')
  expect(query('/test', { ids: 'a,b' })).toBe('/test?ids=a%2Cb')
})

it('keeps the commas and the empty query of a Bybit signature', () => {
  expect(bybit('/test', { ids: 'a,b' }, () => null).to).toBe('/v5/test?ids=a,b')
  expect(bybit('/test', {}, () => null).to).toBe('/v5/test?')
})
