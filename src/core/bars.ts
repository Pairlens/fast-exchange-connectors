// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import type { Candle } from '../types'

/**
 * How far back push() scans for a matching timestamp when a candle arrives
 * out of order (late final confirm after the next bar opened, reconnect
 * replay). Bounded so the hot path stays O(1).
 */
const LATE_UPDATE_SCAN = 5

/**
 * Return a copy with the oldest candle first and the last write at each time.
 * An exchange can change which end comes first. An ordered series only needs
 * a check and, if newest first, a reversal.
 */
export function sortCandlesAscending(candles: Array<Candle>): Array<Candle> {
  const sorted = candles.slice()
  if (sorted.length < 2) return sorted
  const newestFirst = sorted[0].ts > sorted[sorted.length - 1].ts
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1].ts
    const b = sorted[i].ts
    if (newestFirst ? a > b : a < b) continue
    // A stable sort keeps the last write last even for descending input.
    sorted.sort((a, b) => a.ts - b.ts)
    let end = 0
    for (const bar of sorted) {
      if (end && sorted[end - 1].ts === bar.ts) end--
      sorted[end++] = bar
    }
    sorted.length = end
    return sorted
  }
  return newestFirst ? sorted.reverse() : sorted
}

// Returns false only when a late update is too old for this view.
/** @internal */
export function putCandle(
  bars: Array<Candle>,
  candle: Candle,
  max: number,
): boolean {
  const n = bars.length
  const last = n ? bars[n - 1] : null
  if (last && last.ts === candle.ts) {
    bars[n - 1] = candle
  } else if (last && candle.ts < last.ts) {
    const lowest = Math.max(0, n - LATE_UPDATE_SCAN)
    for (let i = n - 2; i >= lowest; i--) {
      if (bars[i].ts === candle.ts) {
        bars[i] = candle
        return true
      }
    }
    return false
  } else {
    if (n >= max) bars.shift()
    bars.push(candle)
  }
  return true
}

/** The first bar at or after a time, or strictly after it if exclusive.
 * @internal
 */
export function firstAt(
  candles: ReadonlyArray<Candle>,
  ts: number,
  exclusive = false,
): number {
  let low = 0
  let high = candles.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (exclusive ? candles[mid].ts <= ts : candles[mid].ts < ts) low = mid + 1
    else high = mid
  }
  return low
}
