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

/** Many exchanges put counts or checksums after the two fields we use. */
export const level = (
  row: readonly [string | number, string | number, ...unknown[]],
): Level => [Number(row[0]), Number(row[1])]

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
  open: Number(row[1]),
  high: Number(row[2]),
  low: Number(row[3]),
  close: Number(row[4]),
  volume: Number(row[5]),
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
