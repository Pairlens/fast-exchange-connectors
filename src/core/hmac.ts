// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** Signing with a secret both sides know, as most exchanges want it. */

import { hmac } from '@noble/hashes/hmac.js'
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js'
import { fromBase64 } from './base64'
import { bytesOf, encoder, hex } from './encoding'
import type { Key } from '../types'

export {
  bytesOf,
  hex,
  fromBase64,
  base64,
  base64url,
  jwtPart,
} from './encoding'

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

// digestInto() destroys the clone. Reuse its empty buffers for the next
// synchronous SHA-256 signature. Never share a live state or an output.
let spare: State['base'] | undefined
// A short request can borrow the same storage for its synchronous update
// or for Web Crypto to copy. No borrowed view may survive the call.
const buffer = /* @__PURE__ */ new Uint8Array(1024)
let message: Uint8Array<ArrayBuffer> | undefined

export function requestBytes(text: string): Uint8Array<ArrayBuffer> {
  // At most three UTF-8 bytes per UTF-16 code unit.
  if (text.length * 3 > buffer.length || !encoder.encodeInto)
    return encoder.encode(text)
  const { written } = encoder.encodeInto(text, buffer)
  if (message?.length !== written) message = buffer.subarray(0, written)
  return message
}

/** Prepare the key once. Each request signs its own message on a fresh clone. */
function signInto(key: Key, text: string, tag: Uint8Array): Uint8Array {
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
  const copy = saved.base._cloneInto(spare)
  spare = undefined
  const bytes = requestBytes(text)
  try {
    copy.update(bytes)
  } finally {
    bytes.fill(0)
  }
  copy.digestInto(tag)
  spare = copy
  return tag
}

export const signSha256 = (key: Key, text: string) =>
  signInto(key, text, new Uint8Array(32))

// A string owns its contents, so these bytes can be reused immediately.
const tag = /* @__PURE__ */ new Uint8Array(32)
export const signHex = (key: Key, text: string) => {
  try {
    return hex(signInto(key, text, tag))
  } finally {
    tag.fill(0)
  }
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

// Browser builds can use an asynchronous signer for REST requests.
export const requestHex: (key: Key, text: string) => string | Promise<string> =
  signHex
