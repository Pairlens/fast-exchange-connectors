// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * A sliding-window request budget, for everybody who meters us per address
 * rather than per key.
 *
 * The shape of the problem is always the same. An API allows N requests a
 * minute, and an app spends that budget from several places that cannot see
 * each other: a candle poller, a ticker poller, a pool read, a swap tape. Each one is inside its own cadence while the sum is not, and the
 * sum is what the provider meters. Bursting through the limit then makes the
 * WHOLE provider answer 429 for the next minute, and a 429 on the candle path
 * reads downstream as "this venue does not carry this pair".
 *
 * So requests queue here instead. It is a sliding window rather than a fixed
 * delay because a cold start should be allowed to spend the whole budget at
 * once (first paint must not be paced to death); only once the window is full
 * does anything wait, and then only until the oldest request ages out of it.
 *
 * Two things it is NOT. It is not a retry: a queued request is issued exactly
 * once, and a limit that still gets through is the caller's to classify. And it
 * is not a cache: pacing keeps a steady state legal, caching is what keeps the
 * steady state small.
 */

import { wait } from './time'

export type RequestLimiter = {
  /**
   * Resolves when the caller may issue its request, which may be immediately.
   * Admission is FIFO, so a queued burst keeps its order. `weight` is what it
   * takes out of the capacity, 1 when left out. One that `canWait` is let in
   * when nobody else is waiting.
   */
  acquire: (weight?: number, canWait?: boolean) => Promise<void>
  /**
   * Counts one that goes out no matter what, such as an order. Whoever waits
   * then waits for it too.
   */
  spend: (weight?: number) => void
  /** Hold every caller back until `Date.now() + ms`. Extends, never shortens. */
  cooldown: (ms: number) => void
  /** Callers currently waiting for a slot. Test/diagnostic seam. */
  waiting: () => number
  /**
   * Forget the window and any cool-off. Test seam only: a shared limiter is
   * process-wide, so a suite that trips a cool-off would otherwise make every
   * later test in the same process wait it out.
   */
  reset: () => void
}

export type RequestLimiterOptions = {
  capacity: number
  windowMs: number
  /**
   * For an API that counts otherwise: what was spent comes back little by
   * little, all of it within a window. After a burst one more may go whenever
   * enough is back, and nobody waits for the end of the window.
   */
  refills?: boolean
  /** Injected for tests: a virtual clock keeps them instant and deterministic. */
  now?: () => number
  delay?: (ms: number) => Promise<void>
}

type Caller = { weight: number; go: () => void }

/**
 * Sliding-window limiter, or one that fills up again with `refills`.
 *
 * One loop lets everybody in, which is the part that is easy to get wrong:
 * without it, twenty callers arriving in the same tick would all read the same
 * "one slot free" and all take it. It waits for room and never for a request to
 * finish, so throughput is still the full budget.
 */
export function createRequestLimiter(
  options: RequestLimiterOptions,
): RequestLimiter {
  const { capacity, windowMs, refills } = options
  const now = options.now ?? (() => Date.now())
  const delay = options.delay ?? wait

  // Store timestamp and weight together, without a new object for each
  // millisecond. Drop the expired prefix when it holds half the storage.
  let history: number[] = []
  let first = 0
  let spent = 0
  /** When `spent` was last worked out, where it comes back little by little. */
  let countedAt = 0
  let cooldownUntil = 0
  const callers: Array<Caller> = []
  /** Those who can wait, for as long as there are others. */
  const patient: Array<Caller> = []
  const waiting = () => callers.length + patient.length

  // Count and spend at the same instant, unless a queued request has
  // to wait for capacity to come back. Orders always go straight through.
  function charge(weight: number, queued: boolean): number {
    const t = now()
    if (refills) {
      spent -= ((t - countedAt) * capacity) / windowMs
      if (spent < 0) spent = 0
      countedAt = t
    } else {
      while (first < history.length && t - history[first] >= windowMs) {
        spent -= history[first + 1]
        first += 2
      }
      if (first === history.length) {
        history.length = first = spent = 0
      } else if (first * 2 >= history.length) {
        history = history.slice(first)
        first = 0
      }
    }
    if (queued) {
      if (cooldownUntil > t) return cooldownUntil - t
      const excess = spent + weight - capacity
      if (excess > 0)
        return (
          1 +
          (refills
            ? Math.ceil((excess * windowMs) / capacity)
            : windowMs - (t - history[first]))
        )
    }
    if (!refills) {
      // Requests in the same millisecond leave the window together.
      const last = history.length - 1
      if (
        last > 0 &&
        history[last - 1] === t &&
        Number.isSafeInteger(history[last]) &&
        Number.isSafeInteger(weight)
      ) {
        history[last] += weight
      } else history.push(t, weight)
    }
    spent += weight
    return 0
  }

  // Yield once per admission so that its caller can spend or set a cooldown
  // before the next request. The resolved promise can serve every turn.
  const tick = Promise.resolve()
  const serve = async (): Promise<void> => {
    while (waiting()) {
      // The one before is on its way before the next is looked at.
      await tick
      const line = callers.length ? callers : patient
      const ms = charge(line[0].weight, true)
      // Whoever came meanwhile may be before the one this was for.
      if (ms) await delay(ms)
      else line.shift()!.go()
    }
  }

  return {
    acquire: (weight = 1, canWait) =>
      new Promise((go) => {
        const line = canWait ? patient : callers
        // One that is heavier than the whole budget still goes, alone.
        line.push({ weight: Math.min(weight, capacity), go })
        // The loop always leaves a caller in the queue while it waits.
        if (waiting() === 1) void serve()
      }),
    spend(weight = 1) {
      charge(weight, false)
    },
    cooldown(ms) {
      const until = now() + Math.max(ms, 0)
      if (until > cooldownUntil) cooldownUntil = until
    },
    waiting,
    reset() {
      first = history.length = 0
      spent = 0
      cooldownUntil = 0
    },
  }
}
