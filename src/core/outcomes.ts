// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Outcomes by the exchange's own name for them, for an exchange that has too
 * many to list. Each one is looked up once and kept, and what a file may answer
 * for others along the way is kept too.
 */

import type { Market } from '../types'

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000

type Kept = { market: Market | null; until: number }

export type Outcomes = {
  /** The one we know, as long as that holds. */
  known: (id: string) => Market | null
  /** Those there are, in this order. What the exchange does not have is missing. */
  find: (ids: Array<string>) => Promise<Array<Market>>
  /** What came along with something else. What we know already is as good. */
  learn: (markets: Array<Market>) => void
}

export function createOutcomes(
  places: Array<(ids: Array<string>) => Promise<Array<Market>>>,
): Outcomes {
  const kept = new Map<string, Kept>()
  const underway = new Map<string, Promise<void>>()

  const current = (id: string, now = Date.now()) => {
    const entry = kept.get(id)
    return entry && entry.until > now ? entry : undefined
  }
  const known = (id: string) => current(id)?.market ?? null

  // An explicit lookup can replace a current entry. Markets included with
  // an event only fill gaps in what we already know.
  const keep = (list: Array<Market>, missing?: Set<string>) => {
    const now = Date.now()
    for (const market of list) {
      if (missing || !current(market.id, now)?.market) {
        // A paid outcome is final. Check an expired one again in a minute.
        const { paid, endsAt } = market.outcome ?? {}
        const until =
          paid != null
            ? Infinity
            : Math.max(
                now + MINUTE_MS,
                Math.min(now + HOUR_MS, endsAt ?? Infinity),
              )
        kept.set(market.id, { market, until })
        missing?.delete(market.id)
      }
    }
  }

  const lookUp = async (missing: Set<string>): Promise<void> => {
    for (const place of places) {
      if (!missing.size) break
      keep(await place([...missing]), missing)
    }
    const until = Date.now() + MINUTE_MS
    for (const id of missing) {
      kept.set(id, { market: null, until })
    }
  }

  return {
    known,
    learn(list) {
      keep(list)
    },
    async find(ids) {
      const now = Date.now()
      // Only missing names need a set. Keep the original list for the reply,
      // including its order and repeated names.
      const need = new Set<string>()
      for (const id of ids) if (!current(id, now)) need.add(id)
      const old = [...need]
      // Lookups remove answered names from this set. Keep a separate
      // list of the names to release, even when a later request fails.
      if (underway.size)
        for (const id of old) if (underway.has(id)) need.delete(id)
      if (need.size) {
        const fresh = underway.size ? [...need] : old
        const mine = lookUp(need).finally(() => {
          for (const id of fresh) underway.delete(id)
        })
        for (const id of fresh) underway.set(id, mine)
      }
      try {
        // Many names can belong to the same request. Wait once for each.
        const waiting = new Set<Promise<void>>()
        for (const id of old) waiting.add(underway.get(id)!)
        await Promise.all(waiting)
      } catch (error) {
        // What we knew an hour ago beats nothing.
        if (old.some((id) => !kept.get(id)?.market)) throw error
      }
      const found: Array<Market> = []
      for (const id of ids) {
        const market = kept.get(id)?.market
        if (market) found.push(market)
      }
      return found
    },
  }
}
