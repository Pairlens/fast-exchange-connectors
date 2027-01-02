// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { constants, deflateRawSync, gzipSync } from 'node:zlib'
import { describe, expect, it } from 'bun:test'
import { inflate, unpackText, unzip } from '../core/inflate'
import { readJson } from '../core/json'

describe('unpacking a frame', () => {
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
  const words = JSON.stringify(
    Array.from({ length: 3000 }, (_, i) => ({
      p: (48000 + ((i * 7919) % 1000) / 10).toFixed(1),
      s: ((i * 104729) % 99991) / 1000,
    })),
  )
  const noise = Uint8Array.from({ length: 70_000 }, (_, i) =>
    Math.floor(Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 256),
  )

  it.each([
    ['as it is', { level: 0 }],
    ['quickly', { level: 1 }],
    ['tightly', { level: 9 }],
    ['with the codes everybody knows', { strategy: constants.Z_FIXED }],
    ['without looking back', { strategy: constants.Z_HUFFMAN_ONLY }],
  ])('reads what was packed %s', (_, how) => {
    expect(text(inflate(deflateRawSync(words, how)))).toBe(words)
    expect(inflate(deflateRawSync(noise, how))).toEqual(noise)
    expect(inflate(deflateRawSync('', how)).length).toBe(0)
  })

  it('finds the next byte boundary between compressed and stored blocks', () => {
    const first = deflateRawSync('one', {
      strategy: constants.Z_FIXED,
      finishFlush: constants.Z_SYNC_FLUSH,
    })
    const last = deflateRawSync('two', { level: 0 })
    expect(text(inflate(new Uint8Array([...first, ...last])))).toBe('onetwo')
  })

  it('rejects reserved length codes before reading a distance', () => {
    // A final block with fixed codes, starting with symbol 286 or 287.
    for (const byte of [3, 7]) {
      expect(() => inflate(Uint8Array.of(0x1b, byte))).toThrow(
        'code nobody defined',
      )
    }
  })

  it('bounds the initial buffer and every increase by the output limit', () => {
    for (const length of [17, 7_000]) {
      const expected = new Uint8Array(length).fill(42)
      const frame = deflateRawSync(expected)
      const got = inflate(frame, length)
      expect(got).toEqual(expected)
      expect(got.buffer.byteLength).toBeLessThanOrEqual(length)
      expect(() => inflate(frame, length - 1)).toThrow('too large')
    }
  })

  it('reads a gzip file, whatever is written on it', () => {
    const file = new Uint8Array(gzipSync(words))
    expect(unzip(file)).toBe(words)
    expect(unzip(new TextEncoder().encode(words))).toBe(words)
    const [head, rest] = [file.slice(0, 10), file.slice(10)]
    const name = new TextEncoder().encode('words.json\0')
    const marked = (flags: number, ...more: Array<number>) => {
      const first = head.slice()
      first[3] = flags
      return Uint8Array.from([...first, ...more, ...rest])
    }
    // Something extra, a name, a word about it, and a sum over all of that.
    expect(unzip(marked(4, 3, 0, 1, 2, 3))).toBe(words)
    expect(unzip(marked(8, ...name))).toBe(words)
    expect(unzip(marked(30, 1, 0, 9, ...name, ...name, 1, 2))).toBe(words)
  })

  it("reads the example in Hyperliquid's manual", () => {
    expect(
      JSON.parse(
        unpackText(
          'q1ZyCnFWsqpWyk0syg6oULJSsjQ3NTDQM1Wq1VFyDfFAkTI2MzXQMwJLVVRWWfmFuTiiyBuamOoZKdXWAgA=',
        ),
      ),
    ).toEqual({
      BTC: { markPx: '97500.5' },
      ETH: { markPx: '3650.25' },
      'xyz:NVDA': { markPx: '145.2' },
    })
  })

  it('refuses one that is cut off, and one that never ends', () => {
    const packed = deflateRawSync(words)
    expect(() => inflate(packed.subarray(0, 500))).toThrow('cut off')
    const zeros = deflateRawSync(new Uint8Array(1_000_000))
    expect(() => inflate(zeros, 10_000)).toThrow('too large')
  })
})

describe('long numbers', () => {
  it('stay whole', () => {
    expect(
      readJson('{"id":8389765519993128466,"ids":[1234567890123456789, 5]}'),
    ).toEqual({ id: '8389765519993128466', ids: ['1234567890123456789', 5] })
  })

  it('leave other numbers and texts alone', () => {
    const plain = { price: 0.1234567890123456, ts: 1798566303375, a: '12' }
    expect(readJson(JSON.stringify(plain))).toEqual(plain)
    const said = '{"said":"see:1234567890123456789, please","n":1}'
    expect(readJson(said)).toEqual({
      said: 'see:1234567890123456789, please',
      n: 1,
    })
  })
})
