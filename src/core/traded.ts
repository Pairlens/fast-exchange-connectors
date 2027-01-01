// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * A chart begins with history. After that some exchanges stream candles, some
 * only stream trades or prices, and some need to be asked for each candle.
 *
 * History always has the last word. A trade can get lost on its way, and one
 * that comes in while history is being asked for may be in the answer or not.
 * So a candle that is over is asked for once more, and what we added up ourselves
 * only stands until then.
 *
 * Where history is of prices and not of trades (`watchPrices`) it is the other
 * way round for how high and how low a candle went: history only looks now and
 * then, and we heard every price.
 */

import { isFinal } from '../errors'
import { TIMEFRAME_MS } from '../format'
import { poll } from './asked'
import { firstAt, putCandle, sortCandlesAscending } from './bars'
import {
  HISTORY,
  KEPT_CANDLES,
  addVolume,
  scaleCandles,
  keepAsking,
  listen,
  quietBetween,
  readTrades,
  startOf,
} from './watch'
import type { PriceTick } from '../format'
import type { Candle, Market, Timeframe, Trade } from '../types'
import type { CandleParts, Deps } from './watch'

/** How long an exchange gets to write down the candle that just ended. */
export const SETTLE_MS = 2_500

/** What two looks at the prices of one candle saw. It ends where `later` does. */
const together = (earlier: Candle, later: Candle): Candle => ({
  ...later,
  open: earlier.open,
  high: Math.max(earlier.high, later.high),
  low: Math.min(earlier.low, later.low),
})

/**
 * What a candle does not know yet of the trades that came in while it was asked
 * for. It closes at the price of the last one it counted.
 */
export function after<T extends PriceTick>(
  bar: Candle,
  trades: Array<T>,
  span: Timeframe,
): Array<T> {
  let first = trades.length
  while (first > 0) {
    const { price, ts } = trades[first - 1]
    if (price === bar.close && startOf(ts, span) === bar.ts) break
    first--
  }
  return trades.slice(first)
}

const same = (a: Candle | undefined, b: Candle): boolean =>
  a !== undefined &&
  a.open === b.open &&
  a.high === b.high &&
  a.low === b.low &&
  a.close === b.close &&
  a.volume === b.volume

/** Two views of one candle: a candle only ever grows, so the fuller is newer. */
function fuller(a: Candle, b: Candle): Candle {
  return b.volume >= a.volume ? b : a
}

/**
 * Both lists arrive oldest first. Live updates keep the fuller bar at a
 * shared timestamp. A backfill takes the history as given, keeps earlier
 * gaps filled by the old view and stops at the last bar in the history.
 */
function joined(
  a: Array<Candle>,
  b: Array<Candle>,
  history = false,
): Array<Candle> {
  if (!b.length) return a
  const all: Array<Candle> = []
  let i = 0
  let j = 0
  while (j < b.length || (!history && i < a.length)) {
    if (history && a[i]?.ts === b[j].ts) {
      i++
      continue
    }
    const next =
      j === b.length || (i < a.length && a[i].ts <= b[j].ts) ? a[i++] : b[j++]
    const last = all.length - 1
    if (!history && last >= 0 && all[last].ts === next.ts)
      all[last] = fuller(all[last], next)
    else all.push(next)
  }
  return all
}

export function candleSource(
  deps: Deps,
  market: Market,
  timeframe: Timeframe,
  history: (limit: number) => Promise<Array<Candle>>,
  wanted = HISTORY,
): CandleParts {
  const { asksEveryMs, watchCandles, watchPrices, watchTrades, writesQuiet } =
    deps.file
  const direct = !asksEveryMs && watchCandles
  const stream = asksEveryMs
    ? undefined
    : direct
      ? direct(market, timeframe)
      : (watchPrices ?? watchTrades)?.(market)
  const fill =
    direct &&
    (typeof writesQuiet === 'function' ? writesQuiet(market) : writesQuiet)
  const max = direct ? KEPT_CANDLES : Math.max(KEPT_CANDLES, wanted)
  let buffer: Array<Candle> = []
  const span = TIMEFRAME_MS[timeframe]
  let whole = false
  // History can repeat a timestamp. Only a bulk load can introduce ties.
  // Keep the original reply until the first correction, just as on a poll.
  let ties = false
  function loadHistory(candles: Array<Candle>) {
    buffer = candles.slice(-max)
    ties = buffer.some((bar, i) => bar.ts === buffer[i - 1]?.ts)
  }

  /** The last two candles and any that may have gone by in the meantime. */
  const missing = (ts: number, extra = 1) =>
    Math.min(wanted, Math.max(2, Math.ceil((Date.now() - ts) / span) + extra))

  /** The candles these trades change. One from before the last is too late. */
  const count = (trades: Array<PriceTick>): Array<Candle> => {
    const changed: Array<Candle> = []
    for (const trade of trades) {
      const ts = startOf(trade.ts, timeframe)
      const last = buffer.at(-1)
      if (last && ts < last.ts) continue
      const there = last?.ts === ts ? last : null
      // It was the price before this one all the way until now.
      const { price } = trade
      const open = there?.open ?? (watchPrices && last ? last.close : price)
      const now = {
        ts,
        open,
        high: Math.max(there?.high ?? open, price),
        low: Math.min(there?.low ?? open, price),
        close: price,
        // A price-only feed never adds volume, even if it sends extra fields.
        volume: addVolume(
          there?.volume ?? 0,
          watchPrices ? 0 : (trade as Trade).size,
        ),
      }
      if (there && same(there, now)) continue
      if (watchPrices && last && !there) {
        for (const quiet of quietBetween(last, now, span)) {
          changed.push(quiet)
          putCandle(buffer, quiet, max)
        }
      }
      // A late trade was left out above, so only the last bar can repeat.
      putCandle(changed, now, Infinity)
      putCandle(buffer, now, max)
    }
    return changed
  }

  return {
    view: () => (whole ? buffer : null),
    now: () => (whole ? { whole: true, candles: buffer.slice() } : null),
    start(out) {
      function show() {
        whole = true
        out.say({ whole: true, candles: buffer.slice() })
      }
      function change(candles: Array<Candle>) {
        if (candles.length) out.say({ whole: false, candles })
      }

      /** A poll reports just the changes. A correction to a finished candle
       * also repeats the candles since it, including the live one. */
      function revise(candles: Array<Candle>) {
        if (!whole) {
          loadHistory(candles)
          return show()
        }
        const last = buffer.at(-1)?.ts ?? 0
        const news: Array<Candle> = []
        // Compare every correction with the last value at that time in
        // the previous view, even when the answer repeats a timestamp.
        for (const bar of candles) {
          const before = buffer[firstAt(buffer, bar.ts, true) - 1]
          const there = before?.ts === bar.ts ? before : undefined
          // Keep the gaps of markets that omit quiet minutes.
          if (asksEveryMs && !there && bar.ts <= last) continue
          const next =
            !asksEveryMs && watchPrices && there
              ? { ...together(bar, there), close: bar.close }
              : bar
          if (!same(there, next)) news.push(next)
        }
        if (!news.length) return
        const all = ties ? sortCandlesAscending(buffer) : buffer
        ties = false
        for (const bar of news) {
          const at = firstAt(all, bar.ts)
          if (all[at]?.ts === bar.ts) all[at] = bar
          else all.splice(at, 0, bar)
        }
        buffer = all.length > max ? all.slice(-max) : all
        change(asksEveryMs ? news : all.slice(firstAt(all, news[0].ts)))
      }

      if (asksEveryMs)
        return poll(
          deps,
          market,
          'candles',
          () => {
            const last = buffer.at(-1)
            return history(last ? missing(last.ts) : wanted)
          },
          revise,
          out,
        )

      const timers = new Set<ReturnType<typeof setTimeout>>()
      let stopAsking: () => void = () => {}
      let stopped = false
      let fresh = false
      let settled = 0
      // Only one kind of update can arrive while a history request is pending.
      let waiting = true
      let bars: Array<Candle> = []
      let trades: Array<PriceTick> = []

      function load(limit: number, since: number | null) {
        stopAsking()
        waiting = true
        stopAsking = keepAsking(
          () => history(limit),
          (candles) => {
            let from = since
            const last = candles.at(-1)
            let all: Array<Candle>
            if (direct) {
              // If the request did not reach back to our last candle, what we
              // have is a fresh start. A failed attempt let live updates through.
              if (!candles.length || (from !== null && candles[0].ts > from))
                from = null
              const live = waiting ? bars : buffer
              if (live.length && live[0].ts <= (last?.ts ?? 0) + span)
                fresh = false
              all = joined(joined(from === null ? [] : buffer, candles), live)
              buffer = all.slice(-max)
              bars = []
            } else {
              // History takes precedence over our own count. Keep any gaps in
              // its coverage, and the current candle if we already released it.
              const live = buffer.at(-1)
              all =
                from !== null && whole ? joined(buffer, candles, true) : candles
              if (last && live && !waiting) {
                all = all.slice()
                if (live.ts === last.ts)
                  all[all.length - 1] = (watchPrices ? together : fuller)(
                    last,
                    live,
                  )
                else if (live.ts > last.ts) all.push(live)
              }
              loadHistory(all)
              count(last ? after(last, trades, timeframe) : trades)
              trades = []
              settled = candles.at(-2)?.ts ?? settled
              all = buffer
            }
            waiting = false
            out.state()
            if (whole && from !== null) change(all.slice(firstAt(all, from)))
            else show()
          },
          (error) => {
            if (isFinal(error)) {
              stop()
              out.state({ is: 'refused', error })
              return
            }
            // Let through the live data while history is retried.
            waiting = false
            for (const candle of bars) putCandle(buffer, candle, max)
            change(direct ? bars : count(trades))
            bars = []
            trades = []
          },
        )
      }

      /** Ask history for the final numbers after a candle closes. */
      function settle() {
        history(missing(settled || Date.now())).then(
          (candles) => {
            const last = buffer.at(-1)
            if (stopped || waiting || !last) return
            // The very last price is a sample from right now, not a candle.
            const over = (watchPrices ? candles.slice(0, -1) : candles).filter(
              ({ ts }) => ts < last.ts,
            )
            revise(over.filter(({ ts }) => ts > settled))
            settled = over.at(-1)?.ts ?? settled
          },
          // The next one that ends asks for this one too.
          () => {},
        )
      }

      const leave = listen(
        deps,
        { topics: stream?.topics ?? [] },
        out,
        (news) => {
          const last = buffer.at(-1)
          let candles: Array<Candle>
          if (direct) {
            if (!('candles' in news) || !news.candles.length) return
            candles = sortCandlesAscending(scaleCandles(news.candles, market))
            if (waiting) {
              bars = joined(bars, candles)
              return
            }
            if (fresh && whole && last && candles[0].ts > last.ts) {
              bars = candles
              fresh = false
              return load(missing(last.ts, 2), last.ts)
            }
            fresh = false
            if (fill && last && last.ts + span < candles[0].ts)
              candles = quietBetween(last, candles[0], span).concat(candles)
            for (const bar of candles) putCandle(buffer, bar, max)
          } else {
            const batch = watchPrices
              ? 'prices' in news && news.prices
              : 'trades' in news && readTrades(news.trades, market)
            if (!batch) return
            if (waiting) {
              trades.push(...batch)
              return
            }
            candles = count(batch)
            if (!candles.length) return
          }
          out.state()
          change(candles)
          if (
            !direct &&
            !stopped &&
            last &&
            whole &&
            candles[candles.length - 1].ts > last.ts
          ) {
            const timer = setTimeout(() => {
              timers.delete(timer)
              settle()
            }, SETTLE_MS)
            timers.add(timer)
          }
        },
        undefined,
        () => {
          if (direct) fresh = true
          else if (whole)
            load(missing(settled || Date.now()), buffer.at(-1)?.ts ?? null)
        },
      )
      function stop() {
        stopped = true
        stopAsking()
        for (const timer of timers) clearTimeout(timer)
        timers.clear()
        leave()
      }
      load(wanted, null)
      return stop
    },
  }
}
