// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'bun:test'
import { pack } from '../core/msgpack'

describe('the MessagePack bytes signed for an order', () => {
  it('uses the shortest unsigned integer and puts its high bytes first', () => {
    for (const [value, bytes] of [
      [0, [0]],
      [127, [127]],
      [128, [0xcc, 128]],
      [255, [0xcc, 255]],
      [256, [0xcd, 1, 0]],
      [65535, [0xcd, 255, 255]],
      [65536, [0xce, 0, 1, 0, 0]],
      [2 ** 32 - 1, [0xce, 255, 255, 255, 255]],
      [2 ** 32, [0xcf, 0, 0, 0, 1, 0, 0, 0, 0]],
      [Number.MAX_SAFE_INTEGER, [0xcf, 0, 31, 255, 255, 255, 255, 255, 255]],
    ] as const)
      expect(pack(value)).toEqual(Uint8Array.from(bytes))
    for (const value of [-1, 0.5, NaN, Infinity, 2 ** 53])
      expect(() => pack(value)).toThrow('Cannot be packed')
  })
  it('counts UTF-8 bytes and widens the prefix at each boundary', () => {
    expect([...pack('€')]).toEqual([0xa3, 0xe2, 0x82, 0xac])
    for (const [length, prefix] of [
      [31, [0xbf]],
      [32, [0xd9, 32]],
      [255, [0xd9, 255]],
      [256, [0xda, 1, 0]],
      [65535, [0xda, 255, 255]],
      [65536, [0xdb, 0, 1, 0, 0]],
    ] as const) {
      const bytes = pack('x'.repeat(length))
      expect(bytes.length).toBe(length + prefix.length)
      expect([...bytes.subarray(0, prefix.length)]).toEqual([...prefix])
    }
  })
  it('widens collection counts to two bytes even below 256', () => {
    for (const size of [15, 16]) {
      const list = Array<null>(size).fill(null)
      const record = Object.fromEntries(list.map((v, i) => [String(i), v]))
      const entries = pack(record)
      const array = pack(list)
      expect(array[0]).toBe(size === 15 ? 0x9f : 0xdc)
      expect(entries[0]).toBe(size === 15 ? 0x8f : 0xde)
      if (size === 16) {
        expect([...array.subarray(1, 3)]).toEqual([0, 16])
        expect([...entries.subarray(1, 3)]).toEqual([0, 16])
      }
    }
  })
})
