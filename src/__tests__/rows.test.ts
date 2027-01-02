// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { expect, test } from 'bun:test'
import { candle, level } from '../core/rows'

test('prices and sizes round just as Number does', () => {
  const values = [
    '-0.00000',
    ' 0.00005 ',
    '+1.2345',
    '12e-8',
    '0xFF00',
    '123456.',
    '.00000000000001',
    '1.23.45',
    '1.23456.',
    '９９９９９９',
    '',
    '9007199254740993',
    '999999999999999',
    '0.30000000000000004',
  ]
  for (let n = 1; n <= 18; n++) {
    for (const digits of ['9'.repeat(n), '012345678901234567'.slice(0, n)]) {
      for (let i = 0; i <= n; i++)
        values.push(digits.slice(0, i) + '.' + digits.slice(i))
    }
  }
  for (const text of values) {
    const value = Number(text)
    expect(level([text, value])).toEqual([value, value])
    expect(candle([1, text, text, text, text, text])).toEqual({
      ts: 1,
      open: value,
      high: value,
      low: value,
      close: value,
      volume: value,
    })
  }
})
