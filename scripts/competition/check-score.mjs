// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { packages } from './score.mjs'

test('Packed and unpacked bytes are independent and every rival counts', () => {
  const panel = [
    '@pairlens/fast-exchange-connectors',
    'ccxt',
    'binance',
    '@binance/spot',
    'binance-api-node',
  ].map((name, i) => ({ name, size: i + 100, unpackedSize: i + 200 }))
  assert.equal(packages(panel).packed, true)
  panel.at(-1).size = 99
  assert.equal(packages(panel).packed, false)
  assert.equal(packages(panel).unpacked, true)
  panel[2].unpackedSize = 200
  assert.equal(packages(panel).unpacked, false)
  assert.throws(() => packages(panel.slice(0, -1)))
  panel[1].size = 0
  assert.throws(() => packages(panel))
})
