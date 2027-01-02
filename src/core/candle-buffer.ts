// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { putCandle } from './bars'
import type { Candle } from '../types'

export { sortCandlesAscending } from './bars'

const DEFAULT_MAX = 500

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
    if (!putCandle(this.#buffer, candle, this.#max)) this.#dropped++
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
