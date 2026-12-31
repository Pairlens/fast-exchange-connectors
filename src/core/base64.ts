// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

/** atob returns one character per byte, so the exact size is known. */
export function fromBase64(text: string): Uint8Array {
  const raw = atob(text)
  const decoded = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) decoded[i] = raw.charCodeAt(i)
  return decoded
}
