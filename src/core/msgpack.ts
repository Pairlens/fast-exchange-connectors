// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * MessagePack, for signing: an exchange packs what it was sent and compares the
 * two, so every value has exactly one right form, the shortest. Only what an
 * order is made of: text, whole numbers, yes and no, nothing, lists, records.
 * https://github.com/msgpack/msgpack/blob/master/spec.md
 */

import { bytesOf } from './encoding'

export type Packable =
  | string
  | number
  | boolean
  | null
  | Array<Packable>
  | { [name: string]: Packable }

export function pack(value: Packable): Uint8Array {
  const bytes: Array<number> = []
  // The format assigns consecutive tags to the widths 1, 2, 4 and 8.
  // Collections have no one-byte length. Their first wide tag is at
  // index 1. Smaller sizes and integers fit in the tag itself.
  const count = (n: number, tag: number, room: number, wide: number) => {
    if (n < room) bytes.push(tag | n)
    else {
      const index =
        n < 256 && room !== 16 ? 0 : n < 65536 ? 1 : n < 2 ** 32 ? 2 : 3
      bytes.push(wide + index)
      // Fill the low bytes first. Division by 256 is exact for safe integers.
      let width = 1 << index
      bytes.length += width
      let end = bytes.length
      while (width--) {
        bytes[--end] = n & 255
        n = Math.floor(n / 256)
      }
    }
  }
  const add = (each: Packable): void => {
    if (each === null) bytes.push(0xc0)
    else if (typeof each === 'boolean') bytes.push(each ? 0xc3 : 0xc2)
    else if (typeof each === 'number') {
      if (!Number.isSafeInteger(each) || each < 0) {
        throw new Error(`Cannot be packed: ${each}`)
      }
      count(each, 0, 128, 0xcc)
    } else if (typeof each === 'string') {
      const text = bytesOf(each)
      count(text.length, 0xa0, 32, 0xd9)
      for (const byte of text) bytes.push(byte)
    } else if (Array.isArray(each)) {
      count(each.length, 0x90, 16, 0xdc - 1)
      each.forEach(add)
    } else {
      const entries = Object.entries(each)
      count(entries.length, 0x80, 16, 0xde - 1)
      for (const [name, inside] of entries) {
        add(name)
        add(inside)
      }
    }
  }
  add(value)
  return new Uint8Array(bytes)
}
