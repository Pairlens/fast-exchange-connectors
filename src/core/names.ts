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

/**
 * A short index for two independent insertion orders. The common case is a
 * succession of unique pairs. Keep the two strings in a single circular list.
 * A repeated id can make the insertion orders diverge, so restore the general
 * maps before handling that case. No part of an id is discarded.
 */
export function orderIndex(limit: number): ReturnType<typeof orderNames> {
  if (limit < 1 || limit > 32767) return orderNames(limit)
  let general: ReturnType<typeof orderNames> | undefined
  let size = 0
  let cursor = 0
  let pairs: string[] = []
  let heads = new Uint16Array(128)
  let links = new Uint16Array(128)
  let mask = 63

  // Consecutive numbers and irregular names both tend to vary near the end.
  // This only selects a bucket. Always compare the complete string as well.
  function bucket(key: string, side: number) {
    const n = key.length
    let h = 0
    for (let i = n > 4 ? n - 4 : 0; i < n; i++)
      h = (h * 31 + key.charCodeAt(i)) | 0
    return ((h & mask) << 1) + side
  }

  function index(slot: number, b: number) {
    links[slot] = heads[b]
    heads[b] = slot + 1
  }

  function remove(slot: number) {
    const b = bucket(pairs[slot], slot & 1)
    let p = heads[b] - 1
    if (p === slot) heads[b] = links[slot]
    else {
      while (links[p] !== slot + 1) p = links[p] - 1
      links[p] = links[slot]
    }
  }

  function locate(key: string, b: number) {
    let count = 0
    for (let i = heads[b] - 1; i >= 0; i = links[i] - 1) {
      if (pairs[i] === key) return i
      // An application with a common suffix is better served by the maps.
      if (++count === 10) return -2
    }
    return -1
  }

  function expand() {
    const full = (general = orderNames(limit))
    for (let i = 0; i < size; i++) {
      const slot = ((cursor + limit - size + i) % limit) * 2
      full.put(pairs[slot], pairs[slot + 1])
    }
    pairs = []
    heads = links = new Uint16Array()
    return full
  }

  return {
    forget(key: string) {
      if (general) general.forget(key)
      else if (locate(key, bucket(key, 0)) !== -1) expand().forget(key)
    },
    put(key: string, id: string) {
      if (general) return general.put(key, id)
      if (typeof id !== 'string') return expand().put(key, id)
      let left = bucket(key, 0)
      let right = bucket(id, 1)
      if (locate(key, left) !== -1 || locate(id, right) !== -1)
        return expand().put(key, id)
      const slot = cursor * 2
      if (size === limit) {
        remove(slot)
        remove(slot + 1)
      } else {
        if (size > mask) {
          mask = Math.min(32767, mask * 4 + 3)
          heads = new Uint16Array(2 * (mask + 1))
          links = new Uint16Array(heads.length)
          for (let i = 0; i < slot; i++) index(i, bucket(pairs[i], i & 1))
          left = bucket(key, 0)
          right = bucket(id, 1)
        }
        size++
      }
      pairs[slot] = key
      pairs[slot + 1] = id
      index(slot, left)
      index(slot + 1, right)
      if (++cursor === limit) cursor = 0
    },
    get(key: string, back = false) {
      if (general) return general.get(key, back)
      if (typeof key !== 'string') return
      const slot = locate(key, bucket(key, +back))
      if (slot === -2) return expand().get(key, back)
      return slot < 0 ? undefined : pairs[slot ^ 1]
    },
  }
}
