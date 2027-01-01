// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import { expect, it, spyOn } from 'bun:test'
import { createHmac } from 'node:crypto'
import { hmac } from '@noble/hashes/hmac.js'
import { createExchange } from '../core/exchange'
import {
  base64,
  base64url,
  bytesOf,
  forgetKey,
  hex,
  hmacSha256,
  requestHex as portableHex,
  signHex,
  signSha256,
  signSha256Url,
  signSha384,
  signSha512,
  signSha512Bytes,
} from '../core/hmac'
import { encoder } from '../core/encoding'
import { FakeNet, pretend, pretendAccount } from './pretend'
import type { Balance } from '../types'

import { requestHex, forgetKey as forgetWebKey } from '../core/browser-hmac'

const expectedTag = (secret: string, text: string) =>
  createHmac('sha256', secret).update(text).digest('hex')

it('signs requests synchronously outside the browser', () => {
  const key = { secret: 'example' }
  expect(portableHex(key, 'one')).toBe(expectedTag(key.secret, 'one'))
  forgetKey(key)
})

it('shares a browser key across concurrent requests until rotation or close', async () => {
  const key = { secret: 'first密' }
  const prepare = spyOn(crypto.subtle, 'importKey')
  const sign = spyOn(crypto.subtle, 'sign')
  try {
    const one = requestHex(key, '€')
    const two = requestHex(key, '🙂')
    key.secret = 'next'
    const three = requestHex(key, 'third')
    forgetWebKey(key)
    expect(await Promise.all([one, two, three])).toEqual([
      expectedTag('first密', '€'),
      expectedTag('first密', '🙂'),
      expectedTag('next', 'third'),
    ])
    expect(await requestHex(key, 'fourth')).toBe(expectedTag('next', 'fourth'))
    expect(prepare).toHaveBeenCalledTimes(3)
    expect(sign).toHaveBeenCalledTimes(4)
    for (const [, raw, , extractable, usages] of prepare.mock.calls) {
      expect(extractable).toBe(false)
      expect(usages).toEqual(['sign'])
      expect(raw).toBeInstanceOf(Uint8Array)
      expect((raw as Uint8Array).every((byte) => byte === 0)).toBe(true)
    }
  } finally {
    sign.mockRestore()
    prepare.mockRestore()
    forgetWebKey(key)
  }
})

it('signs overlapping short and long requests and clears the message bytes', async () => {
  const key = { secret: 'private' }
  const sign = spyOn(crypto.subtle, 'sign')
  try {
    await requestHex(key, 'prepare')
    const messages = [
      'same width',
      'new string',
      '€'.repeat(341),
      '€'.repeat(342),
      '💡'.repeat(2048),
      '',
      'short',
    ]
    const pending = messages.map((text) => requestHex(key, text))
    // The portable signer may run before any browser promise resolves.
    expect(signHex(key, 'offline')).toBe(expectedTag(key.secret, 'offline'))
    expect(await Promise.all(pending)).toEqual(
      messages.map((text) => expectedTag(key.secret, text)),
    )
    expect(sign).toHaveBeenCalledTimes(messages.length + 1)
    for (const [, , data] of sign.mock.calls) {
      expect(data).toBeInstanceOf(Uint8Array)
      expect((data as Uint8Array).every((byte) => byte === 0)).toBe(true)
    }
  } finally {
    sign.mockRestore()
    forgetWebKey(key)
  }
})

it('keeps the message intact when a browser signer re-enters or yields', async () => {
  const key = { secret: 'private' }
  await requestHex(key, 'ready')
  const original = crypto.subtle.sign.bind(crypto.subtle)
  const sign = spyOn(crypto.subtle, 'sign').mockImplementationOnce(
    async (algorithm, imported, bytes) => {
      signHex(key, 'nested')
      await requestHex(key, 'inner')
      return original(algorithm, imported, bytes)
    },
  )
  try {
    expect(await requestHex(key, 'outer')).toBe(
      expectedTag(key.secret, 'outer'),
    )
  } finally {
    sign.mockRestore()
    forgetWebKey(key)
  }
})

it('re-encodes text that outgrows a cleared ASCII request', async () => {
  const key = { secret: 'private' }
  try {
    for (const text of ['12345', '1234€', '1234567', '🙂abcde', '', '']) {
      expect(await requestHex(key, text)).toBe(expectedTag(key.secret, text))
    }
  } finally {
    forgetWebKey(key)
  }
})

it.each(['importKey', 'sign'] as const)(
  'uses the original secret if Web Crypto rejects %s after rotation',
  async (method) => {
    const key = { secret: 'first' }
    const fail = spyOn(crypto.subtle, method).mockRejectedValueOnce(new Error())
    try {
      const pending = requestHex(key, 'one')
      key.secret = 'next'
      expect(await pending).toBe(expectedTag('first', 'one'))
      expect(fail).toHaveBeenCalledTimes(1)
      expect(await requestHex(key, 'two')).toBe(expectedTag('next', 'two'))
    } finally {
      fail.mockRestore()
      forgetWebKey(key)
    }
  },
)

it('can import the same key again after the browser rejects it', async () => {
  const key = { secret: 'retry' }
  const prepare = spyOn(crypto.subtle, 'importKey').mockRejectedValueOnce(
    new Error(),
  )
  try {
    for (const text of ['message', 'another']) {
      expect(await requestHex(key, text)).toBe(expectedTag(key.secret, text))
    }
    expect(prepare).toHaveBeenCalledTimes(2)
  } finally {
    prepare.mockRestore()
    forgetWebKey(key)
  }
})

it('writes every byte as two lowercase hex digits, including on older browsers', () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i)
  for (const bytes of [all, all.subarray(5, 37), new Uint8Array()]) {
    const expected = Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
    expect(hex(bytes)).toBe(expected)
    Object.defineProperty(bytes, 'toHex', { value: undefined })
    expect(hex(bytes)).toBe(expected)
  }
})

it('keeps Base64 padding for signatures and drops it for tokens', () => {
  const all = Uint8Array.from({ length: 270 }, (_, i) => (i + 251) % 256)
  for (const n of [0, 1, 2, 3, 32, 64, 256]) {
    const bytes = all.subarray(1, n + 1)
    const expected = Buffer.from(bytes)
    for (const native of [true, false]) {
      if (!native)
        Object.defineProperty(bytes, 'toBase64', { value: undefined })
      expect(base64(bytes)).toBe(expected.toString('base64'))
      expect(base64url(bytes)).toBe(expected.toString('base64url'))
    }
  }
})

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

it('matches Node at every SHA-256 block and padding boundary through 1024 bytes', () => {
  const key = { secret: 'example' }
  function check(text: string) {
    const expected = expectedTag(key.secret, text)
    expect(signHex(key, text)).toBe(expected)
    expect(Buffer.from(signSha256(key, text)).toString('hex')).toBe(expected)
  }
  try {
    // Change the contents between blocks so a repeated or skipped block shows.
    const message = Array.from({ length: 1025 }, (_, i) =>
      String.fromCharCode(32 + (i % 95)),
    ).join('')
    // Three-byte characters exercise the full short buffer before the
    // longer messages fall back to streaming.
    const wide = '甲乙丙丁戊'.repeat(69)
    for (let n = 0; n <= message.length; n++) {
      check(message.slice(0, n))
      check(wide.slice(0, Math.floor(n / 3)) + 'ab'.slice(0, n % 3))
    }

    // Keys longer than one block are hashed before use. Count UTF-8 bytes,
    // including the replacement character for each unpaired surrogate.
    for (const secret of [
      '',
      'k'.repeat(63),
      'ø'.repeat(32),
      'ø'.repeat(32) + '!',
      '\ud800€\udc00',
      'long密🙂'.repeat(4096),
    ]) {
      key.secret = secret
      for (const n of [0, 55, 56, 63, 64, 119, 120, 127, 128, 1024])
        check(message.slice(0, n))
      for (const text of [
        '密'.repeat(341),
        '密'.repeat(342),
        '🙂'.repeat(170) + '\ud800',
        'a'.repeat(61) + '\udc00',
        '\ud800\ud800x\udc00\udc00',
        'a\0b',
      ])
        check(text)
    }
  } finally {
    forgetKey(key)
  }
})

it('uses fresh bytes when the encoded length stays the same', () => {
  const keys = [{ secret: 'first' }, { secret: 'second' }]
  for (const text of [
    '123456',
    '世界',
    'abc€',
    '🙂xx',
    'a',
    'b',
    '',
    '',
    'ABCDEF',
  ]) {
    for (const key of keys) {
      const expected = createHmac('sha256', key.secret)
        .update(text)
        .digest('hex')
      expect(signHex(key, text)).toBe(expected)
      expect(hex(signSha256(key, text))).toBe(expected)
    }
  }
  for (const key of keys) forgetKey(key)
})

it('keeps each signature intact when many accounts sign in turn', () => {
  const keys = Array.from({ length: 19 }, (_, i) => ({
    secret: '密'.repeat(i * 3) + i,
  }))
  const tags: Array<[Uint8Array, string]> = []
  for (let i = 0; i < 256; i++) {
    const key = keys[i % keys.length]
    if (i % 7 === 0) forgetKey(key)
    if (i % 13 === 0) key.secret += '!'
    const text = 'x'.repeat(i) + (i % 2 ? '€🙂' : '')
    const expected = createHmac('sha256', key.secret).update(text).digest('hex')
    tags.push([signSha256(key, text), expected])
  }
  for (const key of keys) forgetKey(key)
  for (const [tag, expected] of tags) expect(hex(tag)).toBe(expected)
})

it('keeps the digest and the spelling of a shared secret separate', () => {
  const key = { secret: 'ZmVlZC1rZXk=' }
  const text = 'message with €'
  const bytes = bytesOf(text)
  const plain = bytesOf(key.secret)
  const decoded = Buffer.from(key.secret, 'base64')
  const expected = (hash: string, value: Uint8Array) =>
    createHmac(hash, value).update(text).digest('hex')
  const prepare = spyOn(hmac, 'create')
  try {
    for (let pass = 0; pass < 2; pass++) {
      expect(hex(signSha256(key, text))).toBe(expected('sha256', plain))
      expect(hex(signSha384(key, text))).toBe(expected('sha384', plain))
      expect(hex(signSha384(key, text))).toBe(expected('sha384', plain))
      expect(hex(signSha512(key, text))).toBe(expected('sha512', plain))
      expect(hex(signSha512Bytes(key, bytes))).toBe(expected('sha512', decoded))
      expect(hex(signSha512(key, text))).toBe(expected('sha512', plain))
      expect(hex(signSha256Url(key, text))).toBe(expected('sha256', decoded))
    }
    expect(prepare).toHaveBeenCalledTimes(12)
    for (const [, secret] of prepare.mock.calls) {
      expect(secret.every((byte) => byte === 0)).toBe(true)
    }
    key.secret = '-_8='
    expect(hex(signSha256Url(key, text))).toBe(
      expected('sha256', new Uint8Array([251, 255])),
    )
    key.secret = '$'
    expect(() => signSha512Bytes(key, bytes)).toThrow()
    expect(hex(signSha512(key, text))).toBe(expected('sha512', bytesOf('$')))
    forgetKey(key)
    expect(hex(signSha512(key, text))).toBe(expected('sha512', bytesOf('$')))
    expect(prepare).toHaveBeenCalledTimes(15)
  } finally {
    prepare.mockRestore()
    forgetKey(key)
  }
})

it('retires a key even if a pending request signs after the account closes', async () => {
  const key = { secret: 'example' }
  const net = new FakeNet().answer('/money', [])
  const account = pretendAccount({
    keyFields: ['secret'],
    balances: () => ({
      asks: [{ to: '/money', signed: true, read: (answer) => answer }],
      read: ([answer]: [Array<Balance>]) => answer,
    }),
    sign: ({ to }, key) => ({
      to,
      headers: { Signed: hex(signSha256(key, to)) },
    }),
  })
  const exchange = createExchange(pretend({ account }), {
    network: net.network,
  })
  const prepare = spyOn(hmac, 'create')
  try {
    const mine = exchange.connect({ key })
    const pending = mine.balances()
    // The request is still waiting for its turn in the budget.
    expect(prepare).not.toHaveBeenCalled()
    mine.close()
    expect(await pending).toEqual([])
    expect(prepare).toHaveBeenCalledTimes(1)
    signSha256(key, 'another account')
    expect(prepare).toHaveBeenCalledTimes(2)
  } finally {
    prepare.mockRestore()
    exchange.close()
    forgetKey(key)
  }
})

it.each([true, false])(
  'retires a key when an async signer finishes after close (success %s)',
  async (success) => {
    const started = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const key = { secret: 'example' }
    const net = new FakeNet().answer('/money', [])
    const account = pretendAccount({
      keyFields: ['secret'],
      balances: () => ({
        asks: [{ to: '/money', signed: true, read: (answer) => answer }],
        read: ([answer]: [Array<Balance>]) => answer,
      }),
      sign: async ({ to }, key) => {
        started.resolve()
        await resume.promise
        const Signed = signHex(key, to)
        if (!success) throw new Error('Rejected ' + key.secret)
        return { to, headers: { Signed } }
      },
    })
    const exchange = createExchange(pretend({ account }), {
      network: net.network,
    })
    const prepare = spyOn(hmac, 'create')
    try {
      const mine = exchange.connect({ key })
      const pending = mine.balances()
      await started.promise
      mine.close()
      resume.resolve()
      if (success) expect(await pending).toEqual([])
      else
        await expect(pending).rejects.toMatchObject({
          kind: 'key',
          unsent: true,
        })
      expect(net.sent).toHaveLength(success ? 1 : 0)
      expect(prepare).toHaveBeenCalledTimes(1)
      signHex(key, 'a separate account')
      expect(prepare).toHaveBeenCalledTimes(2)
    } finally {
      prepare.mockRestore()
      exchange.close()
      forgetKey(key)
    }
  },
)

it('retires prepared keys on a change of signer, secret or owner', () => {
  const key = { secret: 'example' }
  const prepare = spyOn(hmac, 'create')
  const bytes = bytesOf('another message')
  try {
    for (const text of ['one', 'two', 'three']) signSha512(key, text)
    expect(prepare).toHaveBeenCalledTimes(2)
    key.secret = 'new secret'
    signSha512(key, 'four')
    signSha384(key, 'five')
    expect(prepare).toHaveBeenCalledTimes(2 + 2)
    forgetKey(key)
    for (const result of prepare.mock.results) {
      expect(result.type).toBe('return')
      if (result.type === 'return') {
        expect(() => result.value.update(bytes)).toThrow()
      }
    }
  } finally {
    prepare.mockRestore()
    forgetKey(key)
  }
})

it('signs urgent requests immediately while Web Crypto signs other requests', async () => {
  const key = { secret: 'first密' }
  const prepare = spyOn(crypto.subtle, 'importKey')
  try {
    const first = requestHex(key, 'read one')
    for (const text of ['buy', 'sell, €', 'cancel']) {
      expect(requestHex(key, text, true)).toBe(expectedTag('first密', text))
    }
    key.secret = 'second'
    expect(requestHex(key, 'cancel', true)).toBe(
      expectedTag('second', 'cancel'),
    )
    const second = requestHex(key, 'read two')
    forgetWebKey(key)
    expect(await first).toBe(expectedTag('first密', 'read one'))
    expect(await second).toBe(expectedTag('second', 'read two'))
    expect(prepare).toHaveBeenCalledTimes(2)
  } finally {
    prepare.mockRestore()
    forgetWebKey(key)
  }
})

it('keeps the message intact when an encoder signs a nested order', () => {
  const key = { secret: 'example' }
  const original = encoder.encodeInto.bind(encoder)
  const encode = spyOn(encoder, 'encodeInto').mockImplementationOnce(
    (text, bytes) => {
      const result = original(text, bytes)
      expect(signHex(key, 'inner')).toBe(expectedTag(key.secret, 'inner'))
      return result
    },
  )
  try {
    expect(signHex(key, 'outer')).toBe(expectedTag(key.secret, 'outer'))
    expect(encode).toHaveBeenCalledTimes(1)
  } finally {
    encode.mockRestore()
    forgetKey(key)
  }
})

it.each(['rotation', 'close'])(
  'finishes with the original secret after a nested key %s',
  (change) => {
    const key = { secret: 'original' }
    const original = encoder.encodeInto.bind(encoder)
    signHex(key, 'prepare')
    const encode = spyOn(encoder, 'encodeInto').mockImplementationOnce(
      (text, bytes) => {
        const result = original(text, bytes)
        if (change === 'rotation') key.secret = 'new secret'
        else forgetKey(key)
        expect(hex(signSha256(key, 'nested'))).toBe(
          expectedTag(key.secret, 'nested'),
        )
        return result
      },
    )
    try {
      expect(signHex(key, 'outer')).toBe(expectedTag('original', 'outer'))
      expect(encode).toHaveBeenCalled()
      expect(signHex(key, 'next')).toBe(expectedTag(key.secret, 'next'))
    } finally {
      encode.mockRestore()
      forgetKey(key)
    }
  },
)

it('clears a partially encoded message and signs again after the encoder throws', () => {
  const key = { secret: 'example' }
  const original = encoder.encodeInto.bind(encoder)
  signHex(key, 'prepare')
  const encode = spyOn(encoder, 'encodeInto').mockImplementationOnce(
    (text, bytes) => {
      original(text, bytes)
      throw new Error('Encoding stopped')
    },
  )
  try {
    expect(() => signHex(key, 'message')).toThrow('Encoding stopped')
    const [, bytes] = encode.mock.calls[0]
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect((bytes as Uint8Array).every((byte) => byte === 0)).toBe(true)
    expect(hex(signSha256(key, 'retry'))).toBe(expectedTag(key.secret, 'retry'))
    expect(encode).toHaveBeenCalledTimes(2)
    expect(signHex(key, 'again')).toBe(expectedTag(key.secret, 'again'))
  } finally {
    encode.mockRestore()
    forgetKey(key)
  }
})

it('keeps a signature intact if hex encoding signs another order', () => {
  const key = { secret: 'example' }
  const target = Uint8Array.prototype
  const original = Object.getOwnPropertyDescriptor(target, 'toHex')
  let nested = false
  Object.defineProperty(target, 'toHex', {
    configurable: true,
    value(this: Uint8Array) {
      if (!nested) {
        nested = true
        expect(signHex(key, 'inner')).toBe(expectedTag(key.secret, 'inner'))
      }
      return Buffer.from(this).toString('hex')
    },
  })
  try {
    expect(signHex(key, 'outer')).toBe(expectedTag(key.secret, 'outer'))
    expect(nested).toBe(true)
  } finally {
    if (original) Object.defineProperty(target, 'toHex', original)
    else Reflect.deleteProperty(target, 'toHex')
    forgetKey(key)
  }
})

it('clears both short and streaming digests when hex encoding throws', () => {
  const key = { secret: 'example' }
  const target = Uint8Array.prototype
  const original = Object.getOwnPropertyDescriptor(target, 'toHex')
  const captured: Uint8Array[] = []
  Object.defineProperty(target, 'toHex', {
    configurable: true,
    value(this: Uint8Array) {
      captured.push(new Uint8Array(this.buffer))
      throw new Error('Hex encoding stopped')
    },
  })
  try {
    for (const text of ['cancel', 'long request'.repeat(100)]) {
      expect(() => signHex(key, text)).toThrow('Hex encoding stopped')
    }
    expect(captured).toHaveLength(2)
    for (const bytes of captured)
      expect(bytes.every((byte) => byte === 0)).toBe(true)
  } finally {
    if (original) Object.defineProperty(target, 'toHex', original)
    else Reflect.deleteProperty(target, 'toHex')
    forgetKey(key)
  }
  expect(signHex(key, 'retry')).toBe(expectedTag(key.secret, 'retry'))
  forgetKey(key)
})
