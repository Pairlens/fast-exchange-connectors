// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import type { Candle } from '../types'

const DEFAULT_MAX = 500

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

/**
 * A bounded buffer of candles in chronological order. By default it keeps 500.
 */
export class CandleBuffer {
  #buffer: Array<Candle> = []
  readonly #max: number
  #dropped = 0

  constructor(max = DEFAULT_MAX) {
    this.#max = max
  }

  /** Total candles in buffer. */
  get length(): number {
    return this.#buffer.length
  }

  /** Stale out-of-order candles dropped because no matching ts was found. */
  get droppedCount(): number {
    return this.#dropped
  }

  /**
   * Push a candle. If the last candle has the same timestamp,
   * update it in place (upsert). Otherwise append.
   * A candle older than the last one is a late update: it replaces the
   * matching entry in place (bounded backward scan) or is dropped as stale.
   * Evicts the oldest candle if buffer is at capacity.
   */
  push(candle: Candle): void {
    const bars = this.#buffer
    const n = bars.length
    const last = n ? bars[n - 1] : null
    if (last && last.ts === candle.ts) {
      bars[n - 1] = candle
    } else if (last && candle.ts < last.ts) {
      const lowest = Math.max(0, n - LATE_UPDATE_SCAN)
      for (let i = n - 2; i >= lowest; i--) {
        if (bars[i].ts === candle.ts) {
          bars[i] = candle
          return
        }
      }
      this.#dropped++
    } else {
      if (n >= this.#max) bars.shift()
      bars.push(candle)
    }
  }

  /** Bulk load candles (e.g., from REST backfill). Clears existing data. */
  load(candles: Array<Candle>): void {
    this.#buffer = candles.slice(-this.#max)
  }

  /** Get a snapshot (copy) of all candles in chronological order. */
  snapshot(): Array<Candle> {
    return this.#buffer.slice()
  }

  /** Get the last candle, or null if empty. */
  last(): Candle | null {
    return this.#buffer.at(-1) ?? null
  }

  /** Clear all candles. */
  clear(): void {
    this.#buffer = []
  }
}
