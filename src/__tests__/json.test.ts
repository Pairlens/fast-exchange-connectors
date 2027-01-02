// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'bun:test'
import { hasLong, readJson } from '../core/json'

describe('a long number', () => {
  it('is seen wherever it stands, and never where it is not', () => {
    const pieces = ['"a":', ',', '.', '-', ' ', 'é', '7'.repeat(5)]
    // Always the same ones, so that a failure can be looked at.
    let seed = 7
    const next = (most: number) => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % most
    }
    let found = 0
    for (let turn = 0; turn < 20_000; turn++) {
      let text = ''
      for (let piece = next(9); piece > 0; piece--) {
        text +=
          next(2) === 0 ? pieces[next(pieces.length)] : '4'.repeat(next(20))
      }
      const isThere = /\d{16}/.test(text)
      if (isThere) found++
      if (hasLong(text) !== isThere) throw new Error(`Wrong about ${text}`)
    }
    expect(found).toBeGreaterThan(5_000)
    expect(found).toBeLessThan(15_000)
  })

  it('checks each possible boundary between timestamps and long ids', () => {
    for (let offset = 0; offset < 32; offset++) {
      const prefix = ' '.repeat(offset) + '[1798567200000,'
      for (let left = 0; left < 16; left++) {
        const start = prefix + '8'.repeat(left) + ','
        expect(hasLong(start + '9'.repeat(15))).toBe(false)
        expect(hasLong(start + '9'.repeat(16))).toBe(true)
      }
      const words = 'quoted :9876543210123456789, text'
      const payload = prefix + JSON.stringify(words) + ',-1234567890123456]'
      expect(readJson(payload)).toEqual([
        1798567200000,
        words,
        '-1234567890123456',
      ])
    }
  })

  it('keeps an order number even when another stands inside a sentence', () => {
    const words =
      'an escaped " quote, number :12345678901234567, and a backslash \\'
    expect(
      readJson(`{"said":${JSON.stringify(words)},"id":9876543210123456789}`),
    ).toEqual({
      said: words,
      id: '9876543210123456789',
    })
  })

  it('keeps quoted and numeric IDs exact on both sides of the short reply limit', () => {
    const id = '9876543210987654321'
    for (const length of [511, 512, 513]) {
      const text = `{"quoted":"${id}","ids":[ \t-${id},
${id}]}`
      expect(readJson(text.padStart(length))).toEqual({
        quoted: id,
        ids: ['-' + id, id],
      })
    }
  })

  it('keeps all of its digits, as text', () => {
    expect(
      readJson('{"id":1234567890123456789,"all":[-1234567890123456],"n":12.5}'),
    ).toEqual({
      id: '1234567890123456789',
      all: ['-1234567890123456'],
      n: 12.5,
    })
    // One in a sentence was text already.
    expect(readJson('{"why":"no order :1234567890123456789, sorry"}')).toEqual({
      why: 'no order :1234567890123456789, sorry',
    })
  })
})
