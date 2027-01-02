// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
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

export const encoder = /* @__PURE__ */ new TextEncoder()
export const bytesOf = (text: string): Uint8Array => encoder.encode(text)

export const base64 = (bytes: Bytes): string =>
  bytes.toBase64?.() ?? btoa(Reflect.apply(String.fromCharCode, null, bytes))

export { fromBase64 } from './base64'

/** The unpadded URL-safe Base64 used in JWTs. */
export const base64url = (bytes: Bytes): string =>
  bytes.toBase64?.({ alphabet: 'base64url', omitPadding: true }) ??
  base64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export const jwtPart = (value: object): string =>
  base64url(bytesOf(JSON.stringify(value)))
