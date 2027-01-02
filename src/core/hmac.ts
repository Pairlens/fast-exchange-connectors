// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** Signing with a secret both sides know, as most exchanges want it. */

import { hmac } from '@noble/hashes/hmac.js'
import { _SHA256, sha256, sha384, sha512 } from '@noble/hashes/sha2.js'
import { fromBase64 } from './base64'
import { base64, bytesOf, encoder, hex } from './encoding'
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

// The package pins the noble version that exposes this compression API.
// Run the HMAC boundary and key lifecycle tests before changing that pin.
// A short request fits in one cleared buffer, including the SHA-256
// padding. Noble prepares both HMAC key blocks and processes every round.
// Copy both states before encoding. A wrapped encoder can close the account
// or sign another message with a different secret before returning.
class RequestHash extends _SHA256 {
  finish(data: DataView, size: number) {
    // Each prepared key has already contributed one 64-byte block.
    // Append the high bit, zero padding and the big-endian bit length.
    const end = (size + 9 + 63) & ~63
    data.setUint8(size, 128)
    data.setUint32(end - 4, (64 + size) * 8)
    for (let i = 0; i < end; i += 64) this.process(data, i)
    for (let i = 0; i < 8; i++) data.setInt32(4 * i, this.S[i])
  }
  clear() {
    this.roundClean()
    this.destroy()
  }
}
function buffers() {
  const bytes = new Uint8Array(1024)
  return {
    bytes,
    data: new DataView(bytes.buffer),
    digest: bytes.subarray(0, 32),
    inner: new RequestHash(),
    outer: new RequestHash(),
  }
}
// Null means a nested call must use a separate streaming signer.
let spare: ReturnType<typeof buffers> | null | undefined

/** Prepare the key once. Each request signs its own message on a fresh clone. */
function sign(key: Key, text: string, asHex: true): string
function sign(key: Key, text: string, asHex: false): Uint8Array
function sign(key: Key, text: string, asHex: boolean): string | Uint8Array {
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
  // At most three UTF-8 bytes per UTF-16 code unit. Longer messages
  // use the ordinary streaming API and never borrow the short buffer.
  if (spare === null || text.length * 3 + 9 > 1024 || !encoder.encodeInto) {
    const copy = saved.base.clone()
    try {
      const tag = copy.update(bytesOf(text)).digest()
      if (!asHex) return tag
      try {
        return hex(tag)
      } finally {
        tag.fill(0)
      }
    } finally {
      copy.destroy()
    }
  }
  const work = spare ?? buffers()
  spare = null
  const { inner, outer, bytes, data } = work
  try {
    saved.base.iHash._cloneInto(inner)
    saved.base.oHash._cloneInto(outer)
    inner.finish(data, encoder.encodeInto(text, bytes).written)
    // Clear the message before the digest is passed to the hex encoder.
    bytes.fill(0, 32)
    outer.finish(data, 32)
    // The caller must own the result before we clear and release the buffer.
    return asHex ? hex(work.digest) : work.digest.slice()
  } finally {
    inner.clear()
    outer.destroy()
    bytes.fill(0)
    spare = work
  }
}

export const signSha256 = (key: Key, text: string) => sign(key, text, false)
export const signBase64 = (key: Key, text: string) =>
  base64(signSha256(key, text))
export const signHex = (key: Key, text: string) => sign(key, text, true)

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

// A browser can sign ordinary requests in Web Crypto and send urgent
// requests without waiting for another turn of the event loop.
export const requestHex: (
  key: Key,
  text: string,
  urgent?: boolean,
) => string | Promise<string> = signHex
