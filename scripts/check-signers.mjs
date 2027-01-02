// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Compare the two implementations from an installed tarball on Node.
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function checkSigners(dist) {
  const local = createRequire(join(dist, 'index.js'))
  const selected = local.resolve('#hmac')
  assert.equal(
    realpathSync(selected),
    realpathSync(join(dist, 'core/node-hmac.js')),
  )
  const native = await import(pathToFileURL(selected))
  const portable = await import(pathToFileURL(join(dist, 'core/hmac.js')))
  assert.deepEqual(Object.keys(native), Object.keys(portable))
  const key = { secret: 'example' }
  // Two accounts can share a secret, rotate it independently and close
  // in either order. Compare against a freshly prepared reference.
  const second = { ...key }
  for (const secret of ['example', '次', 'example', '']) {
    key.secret = secret
    for (const account of [key, second]) {
      const expected = portable.signHex({ ...account }, 'order')
      assert.equal(native.requestHex(account, 'order', true), expected)
      native.forgetKey(account)
      assert.equal(native.signHex(account, 'order'), expected)
    }
  }
  native.forgetKey(second)
  const bytes = Uint8Array.of(0, 0xff, 0x80)
  for (const text of ['', 'a'.repeat(1025), '世界🙂', 'x\ud800']) {
    for (const method of ['digest', 'digest512'])
      assert.deepEqual(native[method](text), portable[method](text))
    for (const secret of [bytes, 'key', '密'.repeat(86)]) {
      assert.deepEqual(
        native.hmacSha256(secret, text),
        portable.hmacSha256(secret, text),
      )
    }
    for (const secret of ['', 'k', '🙂\ud800', 'z'.repeat(193)]) {
      key.secret = secret
      for (const method of [
        'signHex',
        'signBase64',
        'signSha256',
        'signSha384',
        'signSha512',
      ]) {
        assert.deepEqual(native[method](key, text), portable[method](key, text))
      }
    }
    key.secret = '-__B'
    assert.deepEqual(
      native.signSha256Url(key, text),
      portable.signSha256Url(key, text),
    )
    key.secret = '+//B'
    const tag = native.signSha512Bytes(key, bytes)
    assert.deepEqual(tag, portable.signSha512Bytes(key, bytes))
    tag.fill(0)
    assert.deepEqual(
      native.signSha512Bytes(key, bytes),
      portable.signSha512Bytes(key, bytes),
    )
    key.secret = '???'
    for (const signer of [native, portable]) {
      assert.throws(() => signer.signSha512Bytes(key, bytes))
      assert.throws(() => signer.signSha256Url(key, text))
      signer.forgetKey(key)
    }
  }
}
