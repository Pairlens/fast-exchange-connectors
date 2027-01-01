// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** Signing with a secret both sides know, as most exchanges want it. */

import { hmac } from '@noble/hashes/hmac.js'
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js'
import { fromBase64 } from './base64'
import type { Key } from '../types'

// Use the typed array methods where available. Older runtimes use the
// same lowercase hex and Base64 alphabets.
type Bytes = Uint8Array & {
  toHex?: () => string
  toBase64?: (options?: {
    alphabet: 'base64url'
    omitPadding: boolean
  }) => string
}

let table: Array<string> | undefined

/** Order ids and signatures only need a few dozen bytes. */
export function hex(bytes: Bytes): string {
  if (bytes.toHex) return bytes.toHex()
  const pairs = (table ??= Array.from({ length: 256 }, (_, byte) =>
    byte.toString(16).padStart(2, '0'),
  ))
  let text = ''
  for (let i = 0; i < bytes.length; i++) text += pairs[bytes[i]]
  return text
}

const encoder = /* @__PURE__ */ new TextEncoder()
export const bytesOf = (text: string): Uint8Array => encoder.encode(text)

// Index by the caller's key object. Nothing here keeps an account alive.
// Closing an account or changing its secret retires the prepared state.
type Hash = Parameters<typeof hmac.create>[0]
type Encode = (secret: string) => Uint8Array
type SignBytes = (key: Key, text: Uint8Array) => Uint8Array
type State = {
  secret: string
  by?: SignBytes
  base: ReturnType<typeof hmac.create>
}

const keys = new WeakMap<Key, State | null>()

export function forgetKey(key: Key): void {
  keys.get(key)?.base.destroy()
  keys.delete(key)
}

// digest() destroys the clone. Reuse its empty buffers for the next
// synchronous SHA-256 signature. Never share a live state or an output.
let spare: State['base'] | undefined

/** Prepare the key once. Each request signs its own message on a fresh clone. */
export function signSha256(key: Key, text: string): Uint8Array {
  const { secret } = key
  let saved = keys.get(key)
  if (!saved || saved.secret !== secret || saved.by) {
    if (saved) forgetKey(key)
    const bytes = bytesOf(secret)
    try {
      saved = { secret, base: hmac.create(sha256, bytes) }
      keys.set(key, saved)
    } finally {
      bytes.fill(0)
    }
  }
  const message = bytesOf(text)
  const copy = saved.base._cloneInto(spare)
  spare = undefined
  const tag = copy.update(message).digest()
  spare = copy
  return tag
}

// The signer identifies both the hash and the spelling of the secret.
// These keys often sign only once. A null entry means the first signature
// used up its state. Keep a base to clone only if the key comes back.
function signer(hash: Hash, read: Encode = bytesOf): SignBytes {
  return function sign(key: Key, text: Uint8Array): Uint8Array {
    const { secret } = key
    const saved = keys.get(key)
    if (saved?.by === sign && saved.secret === secret) {
      return saved.base.clone().update(text).digest()
    }
    let current: ReturnType<typeof hmac.create>
    if (saved) forgetKey(key)
    const bytes = read(secret)
    try {
      current = hmac.create(hash, bytes)
    } finally {
      bytes.fill(0)
    }
    if (saved === undefined) keys.set(key, null)
    else {
      keys.set(key, { secret, by: sign, base: current })
      current = current.clone()
    }
    return current.update(text).digest()
  }
}

// A page that uses one signer can drop the others.
const sign384 = /* @__PURE__ */ signer(sha384)
const sign512 = /* @__PURE__ */ signer(sha512)
export const signSha512Bytes = /* @__PURE__ */ signer(sha512, fromBase64)
const sign256Url = /* @__PURE__ */ signer(sha256, (s) =>
  fromBase64(s.replaceAll('-', '+').replaceAll('_', '/')),
)
export const signSha384: (key: Key, text: string) => Uint8Array = (key, text) =>
  sign384(key, bytesOf(text))
export const signSha512: (key: Key, text: string) => Uint8Array = (key, text) =>
  sign512(key, bytesOf(text))
export const signSha256Url: (key: Key, text: string) => Uint8Array = (
  key,
  text,
) => sign256Url(key, bytesOf(text))

export const hmacSha256 = (
  secret: string | Uint8Array,
  text: string,
): Uint8Array =>
  hmac(
    sha256,
    typeof secret === 'string' ? bytesOf(secret) : secret,
    bytesOf(text),
  )

export const digest = (text: string): Uint8Array => sha256(bytesOf(text))

export const digest512 = (text: string): Uint8Array => sha512(bytesOf(text))

export const base64 = (bytes: Bytes): string =>
  bytes.toBase64?.() ?? btoa(Reflect.apply(String.fromCharCode, null, bytes))

export { fromBase64 }

/** The unpadded URL-safe Base64 used in JWTs. */
export const base64url = (bytes: Bytes): string =>
  bytes.toBase64?.({ alphabet: 'base64url', omitPadding: true }) ??
  base64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export const jwtPart = (value: object): string =>
  base64url(bytesOf(JSON.stringify(value)))
