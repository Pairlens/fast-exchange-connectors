// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import {
  forgetKey as forgetPortable,
  hex,
  hmacSha256,
  requestBytes,
} from './hmac'
import { encoder } from './encoding'
import type { Key } from '../types'

export * from './hmac'

// Socket login needs just one synchronous signature. A page that only
// uses this exchange can leave out the reusable synchronous signer.
export function signHex({ secret }: Key, text: string) {
  const raw = encoder.encode(secret)
  try {
    return hex(hmacSha256(raw, text))
  } finally {
    raw.fill(0)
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

export async function requestHex(key: Key, text: string) {
  const { secret } = key
  const subtle = globalThis.crypto?.subtle
  if (!subtle || !secret) return signHex({ secret }, text)
  let saved = webKeys.get(key)
  try {
    if (saved?.secret !== secret) {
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
    // Web Crypto copies the message before returning the promise.
    const raw = requestBytes(text)
    let signed
    try {
      signed = subtle.sign('HMAC', imported, raw)
    } finally {
      raw.fill(0)
    }
    return hex(new Uint8Array(await signed))
  } catch {
    // The secret may have changed or the account closed while signing.
    if (webKeys.get(key) === saved) webKeys.delete(key)
    return signHex({ secret }, text)
  }
}
