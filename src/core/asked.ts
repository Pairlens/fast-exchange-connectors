// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * The four things there are to watch, at an exchange that streams none of them
 * to us. It is asked again and again, for as long as somebody is watching, and
 * what comes out looks the same as from a stream.
 */

import { isTemporary } from '../errors'
import type { ExchangeFile } from '../format'
import type { Market } from '../types'
import type { Deps, Out } from './watch'

/** One request or timer at a time. Stop even if a callback releases its own watch. */
export function repeat<T>(
  ask: () => Promise<T>,
  got: (answer: T) => number | void,
  failed: (error: unknown) => number | void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  function again(ms: number | void) {
    if (!stopped && ms !== undefined) timer = setTimeout(attempt, ms)
  }
  function attempt() {
    ask().then(
      (answer) => {
        if (!stopped) again(got(answer))
      },
      (error: unknown) => {
        if (!stopped) again(failed(error))
      },
    )
  }
  attempt()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

/** The longest pause between two tries at an exchange that does not answer. */
const MOST_MS = 60_000

type Pace = NonNullable<ExchangeFile['asksEveryMs']>

/** An outcome that has paid trades no more, so once is enough. */
const isOver = ({ outcome }: Market): boolean =>
  outcome !== undefined && outcome.paid !== null

/**
 * Asks, and asks again after `pause`. When nobody answers that gets longer each
 * time, and one miss alone is no news to whoever has something on screen. An
 * exchange that is busy did answer, and said for how long.
 */
export function poll<T>(
  deps: Deps,
  market: Market,
  what: keyof Pace,
  ask: () => Promise<T>,
  got: (answer: T) => void,
  out: Out<never>,
): () => void {
  const pause = deps.file.asksEveryMs?.[what] ?? MOST_MS
  const once = isOver(market)
  let misses = 0
  let since = 0
  return repeat(
    ask,
    (answer) => {
      misses = 0
      since = Date.now()
      got(answer)
      out.state()
      if (!once) return pause
    },
    (cause: unknown) => {
      const error = deps.broken(cause)
      if (!isTemporary(error)) {
        out.state({ is: 'refused', error })
        return
      }
      const longer = error.kind === 'busy' ? pause : pause * 2 ** misses
      const retryInMs = Math.max(
        error.retryAfterMs ?? 0,
        Math.min(longer, MOST_MS),
      )
      if (++misses > 1 || since === 0)
        out.state({ is: 'waiting', retryInMs, error, since })
      return retryInMs
    },
  )
}
