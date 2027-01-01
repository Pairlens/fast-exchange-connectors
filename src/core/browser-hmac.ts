// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { forgetKey as forgetPortable, hex, signHex as signNow } from './hmac'
import { encoder } from './encoding'
import type { Key } from '../types'

export * from './hmac'

// The original account may have closed while Web Crypto was signing.
// A one-off fallback cannot replace a newer prepared key or outlive the call.
function once(secret: string, text: string) {
  const key = { secret }
  try {
    return signNow(key, text)
  } finally {
    forgetPortable(key)
  }
}

export function forgetKey(key: Key) {
  forgetPortable(key)
  webKeys.delete(key)
}

const webKeys = new WeakMap<
  Key,
  { secret: string; imported: Promise<CryptoKey>; key?: CryptoKey }
>()

// A signed query normally contains only ASCII and often has the same
// byte length as the previous one. Lend its cleared array to just one
// request. If UTF-8 needs more space, encode the entire message anew.
let spare: Uint8Array<ArrayBuffer> | undefined
function message(text: string) {
  const bytes = spare
  if (bytes?.length === text.length && encoder.encodeInto) {
    spare = undefined
    if (encoder.encodeInto(text, bytes).read === text.length) return bytes
    bytes.fill(0)
  }
  return encoder.encode(text)
}

export function requestHex(key: Key, text: string, urgent = false) {
  // Time-sensitive orders use the same synchronous signer as other runtimes.
  // Leave the previous key to finish any outstanding Web Crypto requests.
  if (urgent) {
    const saved = webKeys.get(key)
    if (saved && saved.secret !== key.secret) webKeys.delete(key)
    return signNow(key, text)
  }
  return webRequest(key, text)
}

async function webRequest(key: Key, text: string) {
  const { secret } = key
  const subtle = globalThis.crypto?.subtle
  if (!subtle || !secret) {
    forgetKey(key)
    return once(secret, text)
  }
  let saved = webKeys.get(key)
  try {
    if (saved?.secret !== secret) {
      forgetPortable(key)
      const raw = encoder.encode(secret)
      try {
        saved = {
          secret,
          imported: subtle.importKey(
            'raw',
            raw,
            { name: 'HMAC', hash: 'SHA-256' },
            false,
            ['sign'],
          ),
        }
        webKeys.set(key, saved)
      } finally {
        raw.fill(0)
      }
    }
    const imported = (saved.key ??= await saved.imported)
    const raw = message(text)
    try {
      return hex(new Uint8Array(await subtle.sign('HMAC', imported, raw)))
    } finally {
      raw.fill(0)
      if (raw.length <= 1024) spare = raw
    }
  } catch {
    // The secret may have changed or the account closed while signing.
    if (webKeys.get(key) === saved) webKeys.delete(key)
    return once(secret, text)
  }
}
