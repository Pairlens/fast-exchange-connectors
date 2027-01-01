// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * The past of a market, which exchanges give in pages.
 */

import type { Page } from '../format'

/** So many pages in a row with nothing in them, and that is where it began. */
const QUIET_PAGES = 8

/** So many at once. More would be for nothing where a market is new. */
const AT_ONCE = 3

export type PagesBack<T> = {
  /** Null for a page from before anything it tells. */
  ask: (page: Page) => Promise<Array<T>> | null
  perAsk: (before: number | null) => number
  limit: number
  until?: number | null
  /** How many pages more than what should do. */
  more?: number
  /** From one to the next. With it the second page does not wait for the first. */
  spanMs?: number
  /** A page is a stretch of time, and may only have been a quiet one. */
  areTime?: boolean
  /** The page that has this moment in it is the last. */
  after?: number
}

type Asked<T> = Page & { answer: Promise<Array<T>> }

/**
 * Goes back page by page, oldest first. A page can be short for a market that was
 * quiet, so only an empty one is the beginning, and where a page is a stretch of
 * time only a few in a row.
 */
export async function pagesBack<T extends { ts: number }>({
  ask,
  perAsk,
  limit,
  until = null,
  more = 0,
  spanMs = 0,
  areTime = false,
  after = -Infinity,
}: PagesBack<T>): Promise<Array<T>> {
  let atOnce = spanMs ? AT_ONCE : 1

  /** Where a page ends that comes after others is a guess, so it has two more. */
  const askFor = (left: number, from: number | null, most: number) => {
    const asked: Array<Asked<T>> = []
    let before = from
    while (left > 0 && asked.length < Math.min(most, atOnce)) {
      const spare = asked.length > 0 ? 2 : 0
      const page = { limit: Math.min(left + spare, perAsk(before)), before }
      const answer = ask(page)
      if (!answer) break
      // It is read later, or never when an earlier one has all there is.
      answer.catch(() => {})
      asked.push({ ...page, answer })
      if (atOnce === 1) break
      left -= page.limit
      // One later than now, as their clock may be ahead of this one.
      before ??= (Math.floor(Date.now() / spanMs) + 2) * spanMs
      before -= page.limit * spanMs
      if (before <= after) break
    }
    return asked
  }

  let before = until
  // Keep the pages newest first. Prepending each one to a growing array
  // would copy the most recent page once for every page of history.
  const parts: Array<Array<T>> = []
  let count = 0
  const afterFirst = Math.max(limit - perAsk(until), 0)
  let pages = 1 + Math.ceil(afterFirst / perAsk(until ?? 0)) + more
  let quiet = 0
  let ahead: Array<Asked<T>> = []

  for (let asked = 0; asked < pages && count < limit; asked++) {
    const next = ahead.at(0)?.before ?? null
    const leavesGap =
      !areTime && next !== null && before !== null && next <= before - spanMs
    if (leavesGap) {
      atOnce = 1
      ahead = []
    }
    if (ahead.length === 0) {
      ahead = askFor(limit - count, before, pages - asked)
    }
    const page = ahead.shift()
    if (!page) break
    // The pages before it may have gone back further than that already. So this
    // one can have little or nothing new, and does not count.
    const isGuess = !areTime && page.before !== before
    if (isGuess) pages++
    const rows = await page.answer
    const older = chronological(rows.slice(), before)
    // The last ones have the one of right now among them, which began before.
    const begins = areTime
      ? page.before === null
        ? Date.now() - (page.limit - 1) * spanMs
        : page.before - page.limit * spanMs
      : older.at(0)?.ts
    if (older.length > 0) {
      parts.push(older)
      count += older.length
    }
    if (begins !== undefined && begins <= after) break
    if (older.length > 0) {
      quiet = 0
      before = older[0].ts
    } else if (areTime && page.before !== null && quiet < QUIET_PAGES) {
      quiet++
      pages++
      before = Math.min(before!, page.before - page.limit * spanMs)
    } else if (isGuess) {
      atOnce = 1
      ahead = []
    } else break
  }
  if (parts.length === 1 && count <= limit) return parts[0]
  const all = new Array<T>(Math.min(Math.max(0, Math.trunc(limit)) || 0, count))
  let at = all.length
  for (const part of parts) {
    for (let i = part.length - 1; i >= 0 && at > 0; i--) all[--at] = part[i]
  }
  return all
}

/** Remove any overlap while checking the order of the copy. Keep ties in place. */
export function chronological<T extends { ts: number }>(
  rows: Array<T>,
  before: number | null = null,
): Array<T> {
  let last = -Infinity
  // A page in strictly decreasing order can be reversed. Equal
  // timestamps must keep their original order, even after overlap.
  let newestFirst = true
  let ordered = true
  let count = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const ts = row.ts
    if (before !== null && !(ts < before)) continue
    if (count) {
      if (ts < last) ordered = false
      else newestFirst = false
    }
    last = ts
    if (count !== i) rows[count] = row
    count++
  }
  if (count < rows.length) rows.length = count
  return ordered
    ? rows
    : newestFirst
      ? rows.reverse()
      : rows.sort((a, b) => a.ts - b.ts)
}
