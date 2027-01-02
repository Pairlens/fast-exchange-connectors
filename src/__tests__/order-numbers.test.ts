// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'bun:test'
import { orderIndex, orderNumbers } from '../core/names'

// The two directions have their own insertion orders. A new request drops
// only our number, even if the request fails and no reply ever replaces it.
function compare(limit: number, factory = orderNumbers) {
  const actual = factory(limit)
  const numbers = new Map<string, string>()
  const names = new Map<string, string>()
  const seen = new Set<string>()
  function remember(map: Map<string, string>, from: string, to: string) {
    map.set(from, to)
    if (map.size > limit) map.delete(map.keys().next().value!)
  }
  function check() {
    for (const id of seen) {
      expect(actual.get(id)).toBe(numbers.get(id))
      expect(actual.get(id, true)).toBe(names.get(id))
    }
  }
  return {
    send(name: string) {
      seen.add(name)
      numbers.delete(name)
      actual.forget(name)
      check()
    },
    reply(name: string, number: string) {
      seen.add(name)
      seen.add(number)
      remember(numbers, name, number)
      remember(names, number, name)
      actual.put(name, number)
      check()
    },
  }
}

describe('remembering order numbers', () => {
  it('keeps the last 5,000 exact pairs through multiple wraps and a late reply', () => {
    const orders = orderNumbers(5000)
    const own = (i: number) => 'buy-' + String(3 * i).padStart(6, '0')
    const id = (i: number) => String(9007199254740993000n + BigInt(7 * i))
    for (let i = 0; i < 10500; i++) {
      orders.forget(own(i))
      orders.put(own(i), id(i))
    }
    expect(orders.get(own(5499))).toBeUndefined()
    expect(orders.get(id(5499), true)).toBeUndefined()
    expect(orders.get('buy-16500')).toBeUndefined()
    expect(orders.get('buy-016501')).toBeUndefined()
    expect(orders.get(id(5500).slice(-9), true)).toBeUndefined()
    for (let i = 5500; i < 10500; i++) {
      expect(orders.get(own(i))).toBe(id(i))
      expect(orders.get(id(i), true)).toBe(own(i))
    }
    orders.put(own(1), id(1))
    expect(orders.get(own(5500))).toBeUndefined()
    expect(orders.get(id(5500), true)).toBeUndefined()
    expect(orders.get(own(5501))).toBe(id(5501))
    expect(orders.get(id(1), true)).toBe(own(1))
  })

  it('distinguishes changes in prefix, width and nondecimal spellings on either side', () => {
    for (const next of [
      'b02',
      'a002',
      'a2',
      'a2 ',
      'a2\n',
      'a+2',
      'a🟡',
      'a99',
    ]) {
      for (const back of [false, true]) {
        const { reply } = compare(3)
        reply('a00', 'a00')
        reply('a01', 'a01')
        if (back) reply('a02', next)
        else reply(next, 'a02')
        reply('a03', 'a03')
      }
    }
  })

  it('handles refusals, reused ids and replies received out of order', () => {
    for (const limit of [1, 7]) {
      const { send, reply } = compare(limit)
      for (let i = 100; i < 120; i++) {
        send(String(i))
        reply(String(i), String(i + 1))
      }
      send('119')
      send('118')
      reply('118', '120')
      reply('118', '121')
      for (let i = 0; i < 70; i++) {
        const name = 'order-' + (i % 11)
        send(name)
        if (i % 5) reply(name, String(i % 6))
        if (i % 3 === 0) reply('119', String(i))
      }
    }
  })
})

describe('an order index with arbitrary IDs', () => {
  it('keeps both directions exact across growth, eviction and a reused name', () => {
    const orders = orderIndex(5000)
    const own = (n: number) => 'own-' + (Math.imul(n, 7919) >>> 0).toString(16)
    const id = (n: number) => '9000000000000000' + n
    for (let i = 0; i < 12203; i++) {
      orders.forget(own(i))
      orders.put(own(i), id(i))
    }
    for (let i = 0; i < 12203; i++) {
      expect(orders.get(own(i))).toBe(i < 7203 ? undefined : id(i))
      expect(orders.get(id(i), true)).toBe(i < 7203 ? undefined : own(i))
    }
    orders.forget(own(8401))
    expect(orders.get(own(8401))).toBeUndefined()
    expect(orders.get(id(8401), true)).toBe(own(8401))
    orders.put(own(8401), id(12203))
    expect(orders.get(own(7203))).toBe(id(7203))
    expect(orders.get(id(7203), true)).toBeUndefined()
    expect(orders.get(own(8401))).toBe(id(12203))
  })
  it('keeps independent insertion order even with collisions and late replies', () => {
    for (const limit of [1, 9, 27]) {
      const { send, reply } = compare(limit, orderIndex)
      for (let n = 0; n < 40; n++)
        reply('order' + n + 'same', 'exchange' + n + 'same')
      send('order37same')
      reply('order33same', 'exchange38same')
      reply('order37same', 'other')
      reply('order37same', 'other2')
      reply('', 'x')
      send('')
    }
  })
})
