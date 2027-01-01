// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Node's synchronous signer. No key or hash state survives a call here.
import { createHmac, hash } from 'node:crypto'
import { fromBase64 } from '#encoding'
export { bytesOf, hex, fromBase64, base64, base64url, jwtPart } from '#encoding'

export function forgetKey() {}

export const signHex = (key, text) =>
  createHmac('sha256', key.secret).update(text).digest('hex')

// Give callers independent Uint8Arrays with the same slice semantics as
// the portable signer, including on versions of Node without toHex().
const mac = (algorithm, secret, text) =>
  new Uint8Array(createHmac(algorithm, secret).update(text).digest())

export const hmacSha256 = (secret, text) => mac('sha256', secret, text)
export const signSha256 = (key, text) => hmacSha256(key.secret, text)
export const signSha384 = (key, text) => mac('sha384', key.secret, text)
export const signSha512 = (key, text) => mac('sha512', key.secret, text)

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
