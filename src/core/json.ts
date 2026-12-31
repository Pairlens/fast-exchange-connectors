// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Reads JSON without losing long numbers. An order's number can have 19 digits,
 * JavaScript keeps 16, and the last ones would be made up. So a whole number
 * that long becomes text before it is parsed.
 */

const TOO_LONG = 16
const LONG_VALUE = /([:[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g

/** The codes of 0 and 9. */
const isDigit = (code: number): boolean => code >= 48 && code <= 57

/**
 * Whether so many digits stand in a row somewhere. They have to cover every
 * sixteenth place, so only those are looked at. Every message comes by here, and
 * in Chrome and Node a search for them takes as long as reading the message does.
 */
export function hasLong(text: string): boolean {
  for (let at = TOO_LONG - 1; at < text.length; at += TOO_LONG) {
    if (!isDigit(text.charCodeAt(at))) continue
    let first = at
    let last = at
    while (isDigit(text.charCodeAt(first - 1))) first--
    while (isDigit(text.charCodeAt(last + 1))) last++
    if (last - first + 1 >= TOO_LONG) return true
  }
  return false
}

export function readJson(text: string): unknown {
  if (!hasLong(text)) return JSON.parse(text)
  try {
    return JSON.parse(text.replace(LONG_VALUE, '$1"$2"'))
  } catch {
    // A sentence can contain ":1234...," alongside a real order number.
    // Skip entire strings, including escaped quotes, on this rare second pass.
    return JSON.parse(
      text.replace(
        /"(?:[^"\\]|\\.)*"|([:[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g,
        (match, before, digits) => (digits ? `${before}"${digits}"` : match),
      ),
    )
  }
}

/**
 * A number the way it was written, for an exchange that wants no text. A
 * computer's number would make 1e-8 of 0.00000001.
 */
export const exact = (text: string): string => `#${text}`

export const writeJson = (value: unknown): string =>
  JSON.stringify(value).replace(/"#(-?\d+(?:\.\d+)?)"/g, '$1')
