// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import type { Candle, Level, Market } from '../types'

/** Zero and an absent field both mean no quote on these feeds. */
export function above0(
  value: string | number | null | undefined,
): number | null {
  const amount = Number(value)
  return amount > 0 ? amount : null
}

// A book can contain thousands of decimal strings. With at most 15 digits,
// the integer and divisor are both exact. Only the division rounds. Leave
// signs (including negative zero), exponents and longer strings to Number.
const scale: number[] = []
function amount(text: number | string): number {
  if (typeof text !== 'string' || text.length < 6 || text.length > 15)
    return Number(text)
  let value = 0
  let places = 0
  for (let i = 0; i < text.length; i++) {
    const digit = text.charCodeAt(i) - 48
    if (digit >= 0 && digit <= 9) value = value * 10 + digit
    else if (text[i] === '.' && !places) places = text.length - i - 1
    else return Number(text)
  }
  return value / (scale[places] ??= 10 ** places)
}

/** Many exchanges put counts or checksums after the two fields we use. */
export const level = (
  row: readonly [string | number, string | number, ...unknown[]],
): Level => [amount(row[0]), amount(row[1])]

/** A timestamp in milliseconds followed by open, high, low, close and volume. */
export const candle = (
  row: readonly [
    ts: number | string,
    open: string,
    high: string,
    low: string,
    close: string,
    volume: string,
    ...unknown[],
  ],
): Candle => ({
  ts: Number(row[0]),
  open: amount(row[1]),
  high: amount(row[2]),
  low: amount(row[3]),
  close: amount(row[4]),
  volume: amount(row[5]),
})

/** Enough for an immediate price or chart while the market list is on its way. */
export const spot = (id: string, base: string, quote: string): Market => ({
  id,
  kind: 'spot',
  base,
  quote,
  open: true,
  price: {},
  size: { step: '1' },
  contractSize: 1,
})
