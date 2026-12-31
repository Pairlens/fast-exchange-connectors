// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** Signing with a secret both sides know, as most exchanges want it. */

import { hmac } from '@noble/hashes/hmac.js'
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js'
import type { Key } from '../types'

export { bytesToHex as hex } from '@noble/hashes/utils.js'

const encoder = /* @__PURE__ */ new TextEncoder()
export const bytesOf = (text: string): Uint8Array => encoder.encode(text)

// Index by the caller's key object. Nothing here keeps an account alive.
// Closing an account or changing its secret retires the prepared state.
const keys = new WeakMap<
  Key,
  { secret: string; base: ReturnType<typeof hmac.create> }
>()

export function forgetKey(key: Key): void {
  keys.get(key)?.base.destroy()
  keys.delete(key)
}

/** Prepare the key once. Each request signs its own message on a fresh clone. */
export function signSha256(key: Key, text: string): Uint8Array {
  const { secret } = key
  let saved = keys.get(key)
  if (!saved || saved.secret !== secret) {
    if (saved) forgetKey(key)
    const bytes = bytesOf(secret)
    try {
      saved = { secret, base: hmac.create(sha256, bytes) }
      keys.set(key, saved)
    } finally {
      bytes.fill(0)
    }
  }
  return saved.base.clone().update(bytesOf(text)).digest()
}

export const hmacSha256 = (
  secret: string | Uint8Array,
  text: string,
): Uint8Array =>
  hmac(
    sha256,
    typeof secret === 'string' ? bytesOf(secret) : secret,
    bytesOf(text),
  )

export const hmacSha384 = (secret: string, text: string): Uint8Array =>
  hmac(sha384, bytesOf(secret), bytesOf(text))

/** For a secret that is more than text, and signs more than text. */
export const hmacSha512 = (secret: Uint8Array, said: Uint8Array): Uint8Array =>
  hmac(sha512, secret, said)

export const digest = (text: string): Uint8Array => sha256(bytesOf(text))

export const digest512 = (text: string): Uint8Array => sha512(bytesOf(text))

export const base64 = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))

/** Throws when it is none. */
export const fromBase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))
