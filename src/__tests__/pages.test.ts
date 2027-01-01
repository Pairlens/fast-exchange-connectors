// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** The past, page by page, held next to an exchange that knows all of it. */
import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test'
import { chronological, pagesBack } from '../core/pages'
import type { PagesBack } from '../core/pages'
import type { Page } from '../format'

const MINUTE = 60_000
const NOW = Date.UTC(2026, 11, 28, 12, 0, 30)
const MIDDAY = Date.UTC(2026, 11, 28, 12)

/** The candle of so many minutes ago, 0 for the one of right now. */
const ago = (minutes: number) => ({ ts: MIDDAY - minutes * MINUTE })
const all = (from: number) =>
  Array.from({ length: from + 1 }, (_, i) => ago(from - i))

type Bar = { ts: number }

/** By number, like most, or `byTime`: then an older page has what fits in it. */
function exchange(told: Array<Bar>, { byTime = false } = {}) {
  const asked: Array<Page> = []
  /** Those that are asked for in the same moment are one round. */
  let rounds = 0
  let isNew = true
  const ask = async (page: Page): Promise<Array<Bar>> => {
    asked.push(page)
    if (isNew) rounds++
    isNew = false
    await Promise.resolve()
    isNew = true
    const end = page.before ?? Infinity
    const older = told.filter(({ ts }) => ts < end)
    if (!byTime || page.before === null)
      return older.slice(-page.limit).reverse()
    return older.filter(({ ts }) => ts >= end - page.limit * MINUTE)
  }
  const pages = (more: Partial<PagesBack<Bar>>) =>
    pagesBack({
      ask,
      perAsk: () => 200,
      limit: 500,
      more: 2,
      spanMs: MINUTE,
      areTime: byTime,
      ...more,
    })
  return { asked, pages, rounds: () => rounds }
}

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(NOW)
})
afterEach(() => void jest.useRealTimers())

describe('pages of the past', () => {
  it('keep ties in arrival order when the newest rows come first', () => {
    for (const times of [
      [7, 6, 5, 4, 3],
      [7, 6, 5, 5, 4, 3],
      [5, 4, 4, 6, 3],
      [5, 3, 4, 3],
      [3, 4, 5, 6],
      [6, 7],
      [],
    ]) {
      const rows = times.map((ts, at) => ({ ts, at }))
      const expected = rows
        .filter(({ ts }) => ts < 6)
        .sort((a, b) => a.ts - b.ts)
      expect(chronological(rows, 6)).toEqual(expected)
    }
  })

  it('are asked for at the same time', async () => {
    for (const until of [undefined, MIDDAY - 7 * MINUTE]) {
      const { pages, rounds, asked } = exchange(all(5_000))
      const first = until ? 8 : 0
      expect(await pages({ until })).toEqual(all(499 + first).slice(0, 500))
      expect(asked).toHaveLength(3)
      expect(rounds()).toBe(1)
    }
  })

  it('trims excess rows once and never sorts the network response in place', async () => {
    const recent = [ago(1), ago(0), ago(2)]
    const older = [ago(3), ago(5), ago(4), ago(2)]
    const found = await pagesBack({
      limit: 5,
      perAsk: () => 3,
      ask: async ({ before }) => (before === null ? recent : older),
    })
    expect(found).toEqual(all(4))
    expect(recent).toEqual([ago(1), ago(0), ago(2)])
    expect(older).toEqual([ago(3), ago(5), ago(4), ago(2)])
  })

  it('drops overlaps in the middle and preserves the order of tied rows', async () => {
    const rows = [4, 6, 2, 5, 2, 1].map((ts, i) => ({ ts, i }))
    const received = await pagesBack({
      limit: 6,
      until: 5,
      perAsk: () => 6,
      ask: async () => rows,
    })
    expect(received.map(({ i }) => i)).toEqual([5, 2, 4, 0])
    expect(rows.map(({ i }) => i)).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('are three at once and no more', async () => {
    const { pages, rounds, asked } = exchange(all(5_000))
    const before = MIDDAY
    expect(await pages({ limit: 1_000, until: before })).toHaveLength(1_000)
    expect(asked).toHaveLength(5)
    expect(rounds()).toBe(2)
  })

  it('come one by one when nobody knows how long one is', async () => {
    const { pages, rounds } = exchange(all(5_000))
    expect(await pages({ spanMs: undefined })).toEqual(all(499))
    expect(rounds()).toBe(3)
  })

  it('end where the market began', async () => {
    const { pages, asked } = exchange(all(250))
    expect(await pages({})).toEqual(all(250))
    expect(asked.length).toBeLessThanOrEqual(4)
  })

  it('go back further where nobody writes the quiet minutes', async () => {
    const quiet = all(9_000).filter((_, i) => i % 9 === 0)
    const { pages, asked } = exchange(quiet)
    expect(await pages({})).toEqual(quiet.slice(-500))
    // The two that were for nothing, and the three it takes.
    expect(asked).toHaveLength(5)
  })

  it('are as many as somebody wants, with no page to spare', async () => {
    // Every fifth minute is missing, so each page goes back further.
    const told = all(5_000).filter((_, i) => i % 5 > 0)
    for (const limit of [200, 300, 500]) {
      const { pages } = exchange(told)
      expect(await pages({ limit, more: 0 })).toEqual(told.slice(-limit))
    }
  })

  it('have no hole when the clock here is wrong', async () => {
    for (const wrong of [-90, -3, -1, 1, 3, 90]) {
      jest.setSystemTime(NOW + wrong * MINUTE)
      const { pages } = exchange(all(5_000))
      expect(await pages({})).toEqual(all(499))
    }
  })

  it('do not go further than the moment somebody wants', async () => {
    const { pages, asked } = exchange(all(5_000))
    const found = await pages({ after: ago(250).ts, limit: 5_000 })
    expect(found.at(0)!.ts).toBeLessThanOrEqual(ago(250).ts)
    expect(asked).toHaveLength(2)
  })

  it('are the same whichever way they come', async () => {
    let seed = 7
    const chance = () =>
      (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647
    /** A market where nothing happened for so many minutes now and then. */
    const withHoles = (longest: number) => {
      const often = chance() * 0.1
      let hole = 0
      return all(1_500).filter(() => {
        if (hole > 0) hole--
        else if (chance() < often) hole = Math.floor(chance() * longest)
        return hole === 0
      })
    }
    for (let round = 0; round < 300; round++) {
      const until =
        chance() < 0.5 ? undefined : ago(Math.floor(chance() * 300)).ts
      const limit = 1 + Math.floor(chance() * 120)
      const wanted = { limit, until, perAsk: () => 25, more: 100 }
      const truth = (told: Array<Bar>) =>
        told.filter(({ ts }) => ts < (until ?? Infinity)).slice(-limit)
      jest.setSystemTime(NOW + Math.floor((chance() - 0.5) * 6) * MINUTE)
      const long = withHoles(60)
      expect(await exchange(long).pages(wanted)).toEqual(truth(long))
      jest.setSystemTime(NOW)
      const short = withHoles(8)
      const { pages } = exchange(short, { byTime: true })
      expect(await pages(wanted)).toEqual(truth(short))
    }
  })
})
