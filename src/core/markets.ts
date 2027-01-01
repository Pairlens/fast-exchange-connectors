// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import type { Market } from '../types'
import type { KeptMarkets, MarketName } from './exchange'

type Names = (market: Market) => Array<string>
const ids = new WeakMap<Array<Market>, Map<string, Market>>()
const named = new WeakMap<Names, typeof ids>()

/**
 * Share an index between accounts that use the same names. Only the exchange's
 * own ids apply to public prices. A new list always gets a new index.
 */
export function marketsById(
  list: Array<Market>,
  aliases?: Names,
): ReadonlyMap<string, Market> {
  let index = aliases ? named.get(aliases) : ids
  if (!index) {
    index = new WeakMap()
    named.set(aliases!, index)
  }
  let found = index.get(list)
  if (!found) {
    found = new Map()
    if (aliases) {
      for (const market of list)
        for (const name of aliases(market)) found.set(name, market)
    }
    // An exchange's own name always wins over an alias.
    for (const market of list) found.set(market.id, market)
    index.set(list, found)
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

function matches(
  market: Market,
  base: string,
  quote: string,
  settle: string | undefined,
): boolean {
  return (
    market.base === base &&
    market.quote === quote &&
    (settle === undefined || (market.settle ?? '') === settle)
  )
}

/** The first exact match, or the first match ignoring case. */
export function namedMarket(
  here: Listing | null,
  { base, quote, settle }: MarketName,
  spot: boolean,
): Market | null {
  if (!here) return null
  if (here.recent) {
    // Only an exact match is reusable, with the same settlement and spot rules.
    for (let i = 0; i < here.recent.length; i++) {
      const hit = here.recent[i]
      if (
        hit.market.base === base &&
        hit.market.quote === quote &&
        hit.settle === settle &&
        hit.spot === spot
      )
        return hit.market
    }
  }
  return findNamed(here, base, quote, settle, spot)
}

function findNamed(
  here: Listing,
  base: string,
  quote: string,
  settle: string | undefined,
  spot: boolean,
): Market | null {
  const { list } = here
  if (!here.byBase) {
    const recent = (here.recent ??= [])
    if (recent.length < FEW) {
      for (const market of list) {
        if (
          matches(market, base, quote, settle) &&
          (!spot || market.kind === 'spot')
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
    if (matches(each, base, quote, settle)) return each
    // kPEPE is KPEPE to an app that writes everything large.
    if (
      !other &&
      each.base.toUpperCase() === upper &&
      each.quote.toUpperCase() === quote.toUpperCase() &&
      (settle === undefined ||
        (each.settle ?? '').toUpperCase() === settle.toUpperCase())
    )
      other = each
  }
  return other
}
