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

import { isExchangeError, isTemporary } from '../errors'
import { TIMEFRAME_MS } from '../format'
import { poll } from './asked'
import { CandleBuffer, sortCandlesAscending } from './candle-buffer'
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
import type { Candle, CandleNews, Market, Timeframe, Trade } from '../types'
import type { Deps, Source } from './watch'

/** How long an exchange gets to write down the candle that just ended. */
export const SETTLE_MS = 2_500

const grown = (bar: Candle, { price, size }: Trade): Candle => ({
  ts: bar.ts,
  open: bar.open,
  high: Math.max(bar.high, price),
  low: Math.min(bar.low, price),
  close: price,
  volume: addVolume(bar.volume, size),
})

/** What two looks at the prices of one candle saw. It ends where `later` does. */
const together = (earlier: Candle, later: Candle): Candle => ({
  ...later,
  open: earlier.open,
  high: Math.max(earlier.high, later.high),
  low: Math.min(earlier.low, later.low),
})

/** A price as a trade of nothing, which adds up to a candle all the same. */
const asTrade = ({ price, ts }: PriceTick): Trade => ({
  id: '',
  price,
  size: 0,
  side: 'buy',
  ts,
})

/**
 * What a candle does not know yet of the trades that came in while it was asked
 * for. It closes at the price of the last one it counted.
 */
export function after(
  bar: Candle,
  trades: Array<Trade>,
  span: Timeframe,
): Array<Trade> {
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

/** Both history and live updates arrive oldest first. */
function joined(a: Array<Candle>, b: Array<Candle>): Array<Candle> {
  if (!b.length) return a
  const all: Array<Candle> = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    const next =
      j === b.length || (i < a.length && a[i].ts <= b[j].ts) ? a[i++] : b[j++]
    const last = all.length - 1
    if (last >= 0 && all[last].ts === next.ts)
      all[last] = fuller(all[last], next)
    else all.push(next)
  }
  return all
}

/** Copy history and fill its gaps from the earlier view in one pass. */
function backfill(
  earlier: Array<Candle>,
  history: Array<Candle>,
): Array<Candle> {
  if (!history.length) return earlier
  const all: Array<Candle> = []
  let at = 0
  for (const bar of history) {
    while (at < earlier.length && earlier[at].ts < bar.ts)
      all.push(earlier[at++])
    while (earlier[at]?.ts === bar.ts) at++
    all.push(bar)
  }
  return all
}

export function candleSource(
  deps: Deps,
  market: Market,
  timeframe: Timeframe,
  history: (limit: number) => Promise<Array<Candle>>,
  wanted = HISTORY,
): Source<CandleNews> {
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
  const buffer = new CandleBuffer(
    direct ? KEPT_CANDLES : Math.max(KEPT_CANDLES, wanted),
  )
  const span = TIMEFRAME_MS[timeframe]
  let whole = false

  /** The last two candles and any that may have gone by in the meantime. */
  const missing = (ts: number, extra = 1) =>
    Math.min(wanted, Math.max(2, Math.ceil((Date.now() - ts) / span) + extra))

  /** The candles these trades change. One from before the last is too late. */
  const count = (trades: Array<Trade>): Array<Candle> => {
    const changed: Array<Candle> = []
    for (const trade of trades) {
      const ts = startOf(trade.ts, timeframe)
      const last = buffer.last()
      if (last && ts < last.ts) continue
      const there = last?.ts === ts ? last : null
      // It was the price before this one all the way until now.
      const price = watchPrices && last ? last.close : trade.price
      const bar = there ?? {
        ts,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 0,
      }
      const now = grown(bar, trade)
      if (there && same(there, now)) continue
      if (watchPrices && last && !there) {
        for (const quiet of quietBetween(last, bar, span)) {
          changed.push(quiet)
          buffer.push(quiet)
        }
      }
      // A late trade was left out above, so only the last bar can repeat.
      if (changed.at(-1)?.ts === ts) changed.pop()
      changed.push(now)
      buffer.push(now)
    }
    return changed
  }

  return {
    now: () => (whole ? { whole: true, candles: buffer.snapshot() } : null),
    start(out) {
      function show() {
        whole = true
        out.say({ whole: true, candles: buffer.snapshot() })
      }
      function change(candles: Array<Candle>) {
        if (candles.length) out.say({ whole: false, candles })
      }

      /** A poll reports just the changes. A correction to a finished candle
       * also repeats the candles since it, including the live one. */
      function revise(candles: Array<Candle>) {
        if (!whole) {
          buffer.load(candles)
          return show()
        }
        if (!candles.length) return
        const all = buffer.snapshot()
        const last = buffer.last()?.ts ?? 0
        const news: Array<Candle> = []
        // Both lists are oldest first. Usually only the last two bars overlap.
        let at = all.length
        while (at && all[at - 1].ts >= candles[0].ts) at--
        for (const bar of candles) {
          while (at < all.length && all[at].ts < bar.ts) at++
          const there = all[at]?.ts === bar.ts ? all[at] : undefined
          // Keep the gaps of markets that omit quiet minutes.
          if (asksEveryMs && !there && bar.ts <= last) continue
          const next =
            !asksEveryMs && watchPrices && there
              ? { ...together(bar, there), close: bar.close }
              : bar
          if (same(there, next)) continue
          news.push(next)
          if (there) all[at] = next
          else all.splice(at, 0, next)
        }
        if (!news.length) return
        buffer.load(all)
        change(asksEveryMs ? news : all.filter((bar) => bar.ts >= news[0].ts))
      }

      if (asksEveryMs)
        return poll(
          deps,
          market,
          'candles',
          () => {
            const last = buffer.last()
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
      let trades: Array<Trade> = []

      function load(limit: number, since: number | null) {
        stopAsking()
        waiting = true
        stopAsking = keepAsking(() => history(limit), {
          got(candles) {
            let from = since
            const last = candles.at(-1)
            let all: Array<Candle>
            if (direct) {
              // If the request did not reach back to our last candle, what we
              // have is a fresh start. A failed attempt let live updates through.
              if (!candles.length || (from !== null && candles[0].ts > from))
                from = null
              const live = waiting ? bars : buffer.snapshot()
              if (live.length && live[0].ts <= (last?.ts ?? 0) + span)
                fresh = false
              all = joined(
                joined(from === null ? [] : buffer.snapshot(), candles),
                live,
              )
              buffer.load(all)
              bars = []
            } else {
              // History takes precedence over our own count. Keep any gaps in
              // its coverage, and the current candle if we already released it.
              const live = buffer.last()
              all =
                from !== null && whole
                  ? backfill(buffer.snapshot(), candles)
                  : candles
              if (last && live && !waiting) {
                all = all.slice()
                if (live.ts === last.ts)
                  all[all.length - 1] = (watchPrices ? together : fuller)(
                    last,
                    live,
                  )
                else if (live.ts > last.ts) all.push(live)
              }
              buffer.load(all)
              count(last ? after(last, trades, timeframe) : trades)
              trades = []
              settled = candles.at(-2)?.ts ?? settled
              all = buffer.snapshot()
            }
            waiting = false
            out.state()
            if (whole && from !== null)
              change(all.filter((bar) => bar.ts >= from))
            else show()
          },
          failed(error) {
            if (!isTemporary(error) && isExchangeError(error)) {
              stop()
              out.state({ is: 'refused', error })
              return
            }
            // Let through the live data while history is retried.
            waiting = false
            for (const candle of bars) buffer.push(candle)
            change(direct ? bars : count(trades))
            bars = []
            trades = []
          },
        })
      }

      /** Ask history for the final numbers after a candle closes. */
      function settle() {
        history(missing(settled || Date.now())).then(
          (candles) => {
            const last = buffer.last()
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

      const leave = listen(deps, { topics: stream?.topics ?? [] }, out, {
        asked() {
          if (direct) fresh = true
          else if (whole)
            load(missing(settled || Date.now()), buffer.last()?.ts ?? null)
        },
        news(news) {
          const last = buffer.last()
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
            for (const bar of candles) buffer.push(bar)
          } else {
            const batch = watchPrices
              ? 'prices' in news && news.prices.map(asTrade)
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
      })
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
