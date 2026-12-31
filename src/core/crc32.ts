// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** The sum some exchanges put next to an order book, to compare ours with. */

const TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  }
  return value
})

/**
 * Of a text without any letter that takes more than one byte. Passing the
 * previous sum lets a book add one number at a time without joining them.
 */
export function crc32(text: string, previous = 0): number {
  let sum = previous ^ 0xffffffff
  for (let at = 0; at < text.length; at++) {
    sum = TABLE[(sum ^ text.charCodeAt(at)) & 0xff] ^ (sum >>> 8)
  }
  return (sum ^ 0xffffffff) >>> 0
}
