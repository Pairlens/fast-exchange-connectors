// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Unpacks DEFLATE (RFC 1951) in one go. Browsers have it built in, but only as
 * a stream that answers later, and frames of an order book have to be read in
 * the order they came.
 */

import { fromBase64 } from './base64'

/** The order in which the lengths of the length codes are written down. */
const CODE_ORDER = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
]

/** How many codes there are of each length, and the symbols in code order. */
type Codes = { counts: Uint16Array; symbols: Uint16Array }

function codesFrom(lengths: Uint8Array): Codes {
  const counts = new Uint16Array(16)
  for (let i = 0; i < lengths.length; i++) counts[lengths[i]]++
  counts[0] = 0
  const next = new Uint16Array(16)
  for (let i = 1; i < 16; i++) next[i] = next[i - 1] + counts[i - 1]
  const symbols = new Uint16Array(lengths.length)
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i] !== 0) symbols[next[lengths[i]]++] = i
  }
  return { counts, symbols }
}

let fixed: { literals: Codes; distances: Codes } | null = null

function fixedCodes(): { literals: Codes; distances: Codes } {
  if (!fixed) {
    const lengths = new Uint8Array(288)
    lengths.fill(8, 0, 144)
    lengths.fill(9, 144, 256)
    lengths.fill(7, 256, 280)
    lengths.fill(8, 280, 288)
    fixed = {
      literals: codesFrom(lengths),
      distances: codesFrom(new Uint8Array(30).fill(5)),
    }
  }
  return fixed
}

const cutOff = () => new Error('The packed frame is cut off')
const badCode = () => new Error('The packed frame has a code nobody defined')

/** `most` stops a small frame from filling the memory. */
export function inflate(packed: Uint8Array, most = 32 << 20): Uint8Array {
  const buffer = (size: number) => new Uint8Array(Math.min(size, most))
  // Most compressed updates fit in a few hundred bytes.
  let out = buffer(Math.max(256, packed.length * 4))
  let size = 0
  let at = 0
  let held = 0
  let heldBits = 0

  const bits = (count: number): number => {
    while (heldBits < count) {
      if (at >= packed.length) throw cutOff()
      held |= packed[at++] << heldBits
      heldBits += 8
    }
    const value = held & ((1 << count) - 1)
    held >>>= count
    heldBits -= count
    return value
  }

  // Read a symbol one bit at a time from a local copy. Only write the
  // remaining bits back once, when we know how long the symbol was.
  const symbol = ({ counts, symbols }: Codes): number => {
    let word = held
    let left = heldBits
    let code = 0
    let index = 0
    for (let length = 1; length < 16; length++) {
      if (left === 0) {
        if (at >= packed.length) throw cutOff()
        word = packed[at++]
        left = 8
      }
      code |= word & 1
      word >>>= 1
      left--
      const count = counts[length]
      if (code < count) {
        held = word
        heldBits = left
        return symbols[index + code]
      }
      index += count
      // Skip this length's codes. Each remaining prefix has two
      // possible next bits. Count from the first code of that length.
      code = (code - count) << 1
    }
    throw badCode()
  }

  const room = (more: number): void => {
    if (size + more > most) throw new Error('The packed frame is too large')
    if (size + more <= out.length) return
    const larger = buffer(Math.max(out.length * 2, size + more))
    larger.set(out)
    out = larger
  }

  for (let last = false; !last;) {
    last = bits(1) === 1
    const kind = bits(2)
    if (kind === 0) {
      held = 0
      heldBits = 0
      const length = packed[at] | (packed[at + 1] << 8)
      at += 4
      if (at + length > packed.length) {
        throw cutOff()
      }
      room(length)
      out.set(packed.subarray(at, at + length), size)
      size += length
      at += length
      continue
    }
    if (kind === 3) throw new Error('The packed frame has an unknown block')

    let { literals, distances } = fixedCodes()
    if (kind === 2) {
      const literalCount = bits(5) + 257
      const distanceCount = bits(5) + 1
      const codeCount = bits(4) + 4
      const codeLengths = new Uint8Array(19)
      for (let i = 0; i < codeCount; i++) codeLengths[CODE_ORDER[i]] = bits(3)
      const codes = codesFrom(codeLengths)
      const lengths = new Uint8Array(literalCount + distanceCount)
      for (let i = 0; i < lengths.length;) {
        const value = symbol(codes)
        if (value < 16) {
          lengths[i++] = value
          continue
        }
        const repeated = value === 16 && i > 0 ? lengths[i - 1] : 0
        let times =
          value === 16 ? 3 + bits(2) : value === 17 ? 3 + bits(3) : 11 + bits(7)
        while (times-- > 0 && i < lengths.length) lengths[i++] = repeated
      }
      literals = codesFrom(lengths.subarray(0, literalCount))
      distances = codesFrom(lengths.subarray(literalCount))
    }

    for (;;) {
      const value = symbol(literals)
      if (value === 256) break
      if (value < 256) {
        room(1)
        out[size++] = value
        continue
      }
      // Lengths 3 to 10 need no extra bits. Then four codes share
      // each width. Their low two bits select a group of 2 ** width.
      // The last code stands for a match of exactly 258 bytes.
      if (value > 285) throw badCode()
      const run = value - 257
      const width = (run >> 2) - 1
      const length =
        run < 8
          ? run + 3
          : value === 285
            ? 258
            : 3 + ((4 + (run & 3)) << width) + bits(width)
      const step = symbol(distances)
      if (step >= 30) throw badCode()
      // Distances work the same way, with two codes per width.
      const extra = (step >> 1) - 1
      const back =
        step < 4 ? step + 1 : 1 + ((2 + (step & 1)) << extra) + bits(extra)
      if (back > size) throw new Error('The packed frame points outside')
      room(length)
      for (let i = 0; i < length; i++, size++) out[size] = out[size - back]
    }
  }
  return out.subarray(0, size)
}

const text = new TextDecoder()

/** What may stand between the head of a gzip file (RFC 1952) and its bytes. */
const HAS_EXTRA = 4
const HAS_NAME = 8
const HAS_COMMENT = 16
const HAS_CHECK = 2

/** The text in a gzip file. Text that was not packed is read as it is. */
export function unzip(file: Uint8Array): string {
  if (file[0] !== 0x1f || file[1] !== 0x8b) return text.decode(file)
  const flags = file[3]
  let at = 10
  if (flags & HAS_EXTRA) at += 2 + (file[at] | (file[at + 1] << 8))
  for (const words of [HAS_NAME, HAS_COMMENT]) {
    if (flags & words) at = file.indexOf(0, at) + 1
  }
  if (flags & HAS_CHECK) at += 2
  return text.decode(inflate(file.subarray(at)))
}

/** Text that was packed and then written as base64, the way it travels in JSON. */
export function unpackText(base64: string): string {
  return text.decode(inflate(fromBase64(base64)))
}
