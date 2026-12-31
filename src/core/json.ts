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
 * Check a window of 16 characters from its last one. Every run that starts
 * anywhere in that window has to include its last character. As soon as we
 * meet a non-digit we can skip every start up to and including it.
 */
export function hasLong(text: string): boolean {
  let end = TOO_LONG - 1
  while (end < text.length) {
    let at = end
    while (isDigit(text.charCodeAt(at))) {
      at--
      if (end - at === TOO_LONG) return true
    }
    end = at + TOO_LONG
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
