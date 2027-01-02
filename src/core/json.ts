// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Reads JSON without losing long numbers. An order's number can have 19 digits,
 * JavaScript keeps 16, and the last ones would be made up. So a whole number
 * that long becomes text before it is parsed.
 */

const TOO_LONG = 16
const LONG_VALUE = /([:[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g

function digitAt(text: string, at: number): boolean {
  // Unsigned subtraction also excludes characters below zero.
  return (text.charCodeAt(at) - 48) >>> 0 < 10
}

/**
 * Every 16-digit run starting in this window includes its last character.
 * Probe backwards in sevens to find separators quickly among prices and
 * millisecond timestamps. Any non-digit rules out every start through it.
 * Only a full scan can confirm a run.
 */
export function hasLong(text: string): boolean {
  for (let at = TOO_LONG - 1; at < text.length; at += TOO_LONG) {
    if (!digitAt(text, at)) continue
    if (digitAt(text, at - 7)) {
      if (digitAt(text, at - 14)) {
        let left = TOO_LONG - 1
        while (digitAt(text, --at)) {
          if (!--left) return true
        }
      } else at -= 14
    } else at -= 7
  }
  return false
}

export function readJson(text: string): unknown {
  // A quoted order number is already exact. For small replies, look for a
  // number in a value position before paying for the global replacement.
  if (text.length < 512 ? !/[:[,]\s*-?\d{16}/.test(text) : !hasLong(text))
    return JSON.parse(text)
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

/** A JSON string can be embedded verbatim only when it needs no escaping. */
export function simpleJson(value: unknown): value is string {
  return typeof value === 'string' && !/["\\\x00-\x1f\ud800-\udfff]/.test(value)
}
