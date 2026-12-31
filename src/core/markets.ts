// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import type { Market } from '../types'
import type { KeptMarkets, MarketName } from './exchange'

/**
 * A replacement list, including one from another region, gets its own index.
 * Sharing it between prices and accounts must not keep an old list alive.
 */
const ids = new WeakMap<Array<Market>, Map<string, Market>>()

export function marketsById(list: Array<Market>): ReadonlyMap<string, Market> {
  let found = ids.get(list)
  if (!found) {
    found = new Map()
    for (const market of list) found.set(market.id, market)
    ids.set(list, found)
  }
  return found
}

export type Listing = Omit<KeptMarkets, 'from'> & {
  recent?: Array<{ market: Market; settle?: string; spot: boolean }>
  byBase?: { first: Map<string, number>; next: Int32Array }
}

// Looking through a list a few times costs less than indexing every coin.
// A price board or a trading app can justify the full index.
const FEW = 8

/** The first exact match, or the first match ignoring case. */
export function namedMarket(
  here: Listing | null,
  { base, quote, settle }: MarketName,
  spot: boolean,
): Market | null {
  if (!here) return null
  const { list } = here
  if (!here.byBase) {
    // Only an exact match is reusable, with the same settlement and spot rules.
    const recent = (here.recent ??= [])
    for (const hit of recent) {
      if (
        hit.market.base === base &&
        hit.market.quote === quote &&
        hit.settle === settle &&
        hit.spot === spot
      )
        return hit.market
    }
    if (recent.length < FEW) {
      for (const market of list) {
        if (
          market.base === base &&
          market.quote === quote &&
          (!spot || market.kind === 'spot') &&
          (settle === undefined || (market.settle ?? '') === settle)
        ) {
          recent.push({ market, settle, spot })
          return market
        }
      }
    }
    here.recent = undefined
    // Link positions in the list instead of allocating an array per coin.
    // Working backwards leaves the first match first.
    const first = new Map<string, number>()
    const next = new Int32Array(list.length)
    for (let i = list.length - 1; i >= 0; i--) {
      const key = list[i].base.toUpperCase()
      next[i] = first.get(key) ?? -1
      first.set(key, i)
    }
    here.byBase = { first, next }
  }
  const { first, next } = here.byBase
  const upper = base.toUpperCase()
  let other: Market | null = null
  for (let i = first.get(upper) ?? -1; i >= 0; i = next[i]) {
    const each = list[i]
    if (spot && each.kind !== 'spot') continue
    const inWhat = each.settle ?? ''
    if (
      each.base === base &&
      each.quote === quote &&
      (settle === undefined || inWhat === settle)
    )
      return each
    // kPEPE is KPEPE to an app that writes everything large.
    if (
      !other &&
      each.base.toUpperCase() === upper &&
      each.quote.toUpperCase() === quote.toUpperCase() &&
      (settle === undefined || inWhat.toUpperCase() === settle.toUpperCase())
    )
      other = each
  }
  return other
}
