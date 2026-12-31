// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * What somebody called their orders, and what the exchange calls them.
 *
 * An id may have to be written another way for an exchange, and some keep none
 * for what waits for a trigger. So it is remembered here, for as long as the
 * account is open. For everything older the exchange's own words have to do.
 */

import { forgetFirst } from './order-keeper'
import type { OrderNews } from '../format'

const KEPT = 5_000

function keep(all: Map<string, string>, key: string, value: string): void {
  all.set(key, value)
  if (all.size > KEPT) forgetFirst(all)
}

export class OrderNames {
  #given?: Map<string, string>
  #numbers?: Map<string, string>
  #ours?: Map<string, string>

  sending(ownId: string, name: string): void {
    keep((this.#given ??= new Map()), ownId, name)
    // The same id again is another order, whose number nobody knows yet.
    this.#numbers?.delete(ownId)
  }

  placed(ownId: string, id: string): void {
    keep((this.#numbers ??= new Map()), ownId, id)
    keep((this.#ours ??= new Map()), id, ownId)
  }

  /** What it was called, by either of its names. */
  nameOf({ id, ownId }: Pick<OrderNews, 'id' | 'ownId'>): string | null {
    const own = ownId ?? this.#ours?.get(id)
    return own === undefined ? null : (this.#given?.get(own) ?? own)
  }

  /** The exchange's number for one of ours. */
  numberOf(ownId: string): string | null {
    return this.#numbers?.get(ownId) ?? null
  }
}
