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

const realDelay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

type Caller = { weight: number; go: () => void }
type Spend = { at: number; weight: number; next?: Spend }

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
  const { capacity, windowMs, refills = false } = options
  const now = options.now ?? (() => Date.now())
  const delay = options.delay ?? realDelay

  /** Let the oldest request expire without moving the rest of the window. */
  let first: Spend | undefined
  let last: Spend | undefined
  let spent = 0
  /** When `spent` was last worked out, where it comes back little by little. */
  let countedAt = 0
  let cooldownUntil = 0
  const callers: Array<Caller> = []
  /** Those who can wait, for as long as there are others. */
  const patient: Array<Caller> = []
  let isServing = false

  /** Takes back what is not counted any more. */
  const count = (t: number): void => {
    if (refills) {
      spent = Math.max(0, spent - ((t - countedAt) * capacity) / windowMs)
      countedAt = t
      return
    }
    while (first && t - first.at >= windowMs) {
      spent -= first.weight
      first = first.next
    }
    if (!first) {
      last = undefined
      spent = 0
    }
  }

  const spend = (weight: number): void => {
    const t = now()
    count(t)
    if (!refills) {
      // Requests in the same millisecond leave the window together.
      if (
        last?.at === t &&
        Number.isSafeInteger(last.weight) &&
        Number.isSafeInteger(weight)
      ) {
        last.weight += weight
      } else {
        const next = { at: t, weight }
        if (last) last.next = next
        else first = next
        last = next
      }
    }
    spent += weight
  }

  /** How long until there is room for this much, and 0 when there is. */
  const waitFor = (weight: number): number => {
    const t = now()
    count(t)
    if (cooldownUntil > t) return cooldownUntil - t
    if (spent + weight <= capacity) return 0
    // Exactly until the oldest request leaves the window, or until enough is
    // back. `+ 1` so the re-check lands after the boundary rather than on it.
    return refills
      ? Math.ceil(((spent + weight - capacity) * windowMs) / capacity) + 1
      : windowMs - (t - first!.at) + 1
  }

  /** Lets the first one of this line in when there is room. */
  const letIn = (line: Array<Caller>): number => {
    const { weight, go } = line[0]
    const ms = waitFor(weight)
    if (ms > 0) return ms
    line.shift()
    spend(weight)
    go()
    return 0
  }

  const serve = async (): Promise<void> => {
    if (isServing) return
    isServing = true
    while (callers.length + patient.length > 0) {
      // The one before is on its way before the next is looked at.
      await null
      const ms = letIn(callers.length > 0 ? callers : patient)
      // Whoever came meanwhile may be before the one this was for.
      if (ms > 0) await delay(ms)
    }
    isServing = false
  }

  return {
    acquire: (weight = 1, canWait = false) =>
      new Promise((go) => {
        const line = canWait ? patient : callers
        // One that is heavier than the whole budget still goes, alone.
        line.push({ weight: Math.min(weight, capacity), go })
        void serve()
      }),
    spend: (weight = 1) => spend(weight),
    cooldown(ms) {
      const until = now() + Math.max(ms, 0)
      if (until > cooldownUntil) cooldownUntil = until
    },
    waiting: () => callers.length + patient.length,
    reset() {
      first = last = undefined
      spent = 0
      cooldownUntil = 0
    },
  }
}
