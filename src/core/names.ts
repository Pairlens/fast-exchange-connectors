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

export type OrderNames = {
  sending: (ownId: string, given: string) => void
  placed: (ownId: string, id: string) => void
  /** What it was called, by either of its names. */
  nameOf: (order: Pick<OrderNews, 'id' | 'ownId'>) => string | null
  /** The exchange's number for one of ours. */
  numberOf: (ownId: string) => string | null
}

export function keepNames(): OrderNames {
  const given = new Map<string, string>()
  const numbers = new Map<string, string>()
  const ours = new Map<string, string>()
  const keep = (all: Map<string, string>, key: string, value: string): void => {
    all.set(key, value)
    if (all.size > KEPT) forgetFirst(all)
  }
  return {
    sending: (ownId, name) => {
      keep(given, ownId, name)
      // The same id again is another order, whose number nobody knows yet.
      numbers.delete(ownId)
    },
    placed: (ownId, id) => {
      keep(numbers, ownId, id)
      keep(ours, id, ownId)
    },
    nameOf: ({ id, ownId }) => {
      const own = ownId ?? ours.get(id)
      return own === undefined ? null : (given.get(own) ?? own)
    },
    numberOf: (ownId) => numbers.get(ownId) ?? null,
  }
}
