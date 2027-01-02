// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Each call gets its own HMAC. The account can reuse its native secret key.
import { createHmac, createSecretKey, hash } from 'node:crypto'
import { fromBase64 } from '#encoding'
export { bytesOf, hex, fromBase64, base64, base64url, jwtPart } from '#encoding'

const keys = new WeakMap()

export function forgetKey(key) {
  keys.delete(key)
}

// Import the UTF-8 bytes once for a burst of orders. Never reuse the
// handle after a caller changes its secret or closes the account.
function nativeKey(key) {
  const { secret } = key
  const saved = keys.get(key)
  if (saved && saved.secret === secret) return saved.handle
  const handle = createSecretKey(secret)
  keys.set(key, { secret, handle })
  return handle
}

export const signBase64 = (key, text) =>
  createHmac('sha256', nativeKey(key)).update(text).digest('base64')

export const signHex = (key, text) =>
  createHmac('sha256', nativeKey(key)).update(text).digest('hex')

// Give callers independent Uint8Arrays with the same slice semantics as
// the portable signer, including on versions of Node without toHex().
const mac = (algorithm, secret, text) =>
  new Uint8Array(createHmac(algorithm, secret).update(text).digest())

export const hmacSha256 = (secret, text) => mac('sha256', secret, text)
export const signSha256 = (key, text) => mac('sha256', nativeKey(key), text)
export const signSha384 = (key, text) => mac('sha384', nativeKey(key), text)
export const signSha512 = (key, text) => mac('sha512', nativeKey(key), text)

// Keep the same strict Base64 decoding and clear temporary key bytes.
function decoded(algorithm, secret, text) {
  const bytes = fromBase64(secret)
  try {
    return mac(algorithm, bytes, text)
  } finally {
    bytes.fill(0)
  }
}

export const signSha512Bytes = (key, text) =>
  decoded('sha512', key.secret, text)
export const signSha256Url = (key, text) =>
  decoded('sha256', key.secret.replaceAll('-', '+').replaceAll('_', '/'), text)
export const digest = (text) => new Uint8Array(hash('sha256', text, 'buffer'))
export const digest512 = (text) =>
  new Uint8Array(hash('sha512', text, 'buffer'))

export const requestHex = signHex
