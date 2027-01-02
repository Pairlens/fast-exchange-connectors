// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Remember a bounded number of order ids in insertion order. Updating a
 * value keeps its place. Removing and reinserting it puts it at the end.
 */

export type Recent<T = string> = Map<string, T> & {
  oldest?: MapIterator<string>
}

export function keep<T>(
  all: Recent<T>,
  key: string,
  value: T,
  limit: number,
): void {
  all.set(key, value)
  // A live iterator sees later insertions. Starting at the beginning on
  // each eviction can scan thousands of deleted entries on every order.
  if (all.size > limit) all.delete((all.oldest ??= all.keys()).next().value!)
}

// Exchanges may reuse either id independently. Sending again retires only
// the forward mapping until an order number comes back.
export function orderNames(limit: number) {
  const forward: Recent = new Map()
  const reverse: Recent = new Map()
  return {
    forget(key: string) {
      if (forward.delete(key)) forward.oldest = undefined
    },
    put(key: string, id: string) {
      keep(forward, key, id, limit)
      keep(reverse, id, key, limit)
    },
    get(key: string, back = false) {
      return (back ? reverse : forward).get(key)
    },
  }
}

/**
 * A timestamp or counter and an increasing exchange number need no strings
 * or hash tables per order. Each column has a fixed prefix, then up to nine
 * digits (always exact in one word). The last spelling gives us the width.
 */
export function orderNumbers(limit: number): ReturnType<typeof orderNames> {
  let names: ReturnType<typeof orderNames> | undefined
  let pairs: Uint32Array | undefined
  let total = 0
  const last = ['', '']
  const prefix: string[] = []

  function read(slot: number): string {
    const column = slot % 2
    const start = prefix[column]
    return (
      start +
      String(pairs![slot]).padStart(last[column].length - start.length, '0')
    )
  }

  function suffix(text: string, column: number): number {
    const start = (prefix[column] ??= text.replace(/\d{1,9}$/, ''))
    const before = last[column]
    if (
      (total && (text.length !== before.length || text <= before)) ||
      !text.startsWith(start)
    )
      return -1
    // The width check leaves at most nine digits. Read them in place
    // instead of making a substring and scanning it twice per column.
    if (text.length === start.length) return -1
    let value = 0
    for (let i = start.length; i < text.length; i++) {
      const digit = (text.charCodeAt(i) - 48) >>> 0
      if (digit > 9) return -1
      value = value * 10 + digit
    }
    return value
  }

  // The first exception restores the two independent insertion orders.
  // This includes reusing an id and replies arriving out of order.
  function expand() {
    names = orderNames(limit)
    for (let i = Math.max(0, total - limit); i < total; i++) {
      const slot = (i % limit) * 2
      names.put(read(slot), read(slot + 1))
    }
    pairs = undefined
  }

  return {
    forget(key: string) {
      // A newer id cannot already have a number.
      if (!names && key <= last[0]) expand()
      names?.forget(key)
    },
    put(key: string, id: string) {
      if (!names) {
        const x = suffix(key, 0)
        const y = suffix(id, 1)
        if (x >= 0 && y >= 0) {
          // A small account need not allocate the entire history up front.
          if (!pairs || (pairs.length === total * 2 && total < limit)) {
            const grown = new Uint32Array(2 * Math.min(limit, total * 2 || 32))
            if (pairs) grown.set(pairs)
            pairs = grown
          }
          const slot = (total % limit) * 2
          pairs[slot] = x
          pairs[slot + 1] = y
          last[0] = key
          last[1] = id
          total++
          return
        }
        expand()
      }
      names!.put(key, id)
    },
    get(key: string, back = false): string | undefined {
      if (names) return names.get(key, back)
      if (!total) return
      const column = Number(back)
      const wanted = +key.slice(prefix[column].length)
      let lo = Math.max(0, total - limit)
      let hi = total
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        const slot = (mid % limit) * 2 + column
        const found = pairs![slot]
        // The number finds a candidate. Only the exact spelling counts.
        if (found === wanted)
          return read(slot) === key ? read(slot ^ 1) : undefined
        if (found < wanted) lo = mid + 1
        else hi = mid
      }
    },
  }
}
