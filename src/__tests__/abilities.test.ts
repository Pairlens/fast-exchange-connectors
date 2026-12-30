// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'bun:test'
import { createExchange } from '../core/exchange'
import { isExchangeError } from '../errors'
import { mexc } from '../exchanges/mexc'
import { EVERY, LIVE } from './every-exchange'
import { FakeNet, wait } from './pretend'
import type { Abilities, Exchange } from '../core/exchange'
import type { Market } from '../types'
import type { StreamState } from '../core/watch'

type Asked = Exclude<keyof Abilities, `watch${string}` | 'connect'>
type Watched = Extract<keyof Abilities, `watch${string}`>

const nobody = () => {}
const asks: Record<Asked, (of: Exchange, market: Market) => Promise<unknown>> =
  {
    markets: (of) => of.markets(),
    events: (of) => of.events({ busy: true }),
    candles: (of, market) => of.candles(market, of.timeframes[0]),
    ticker: (of, market) => of.ticker(market),
    tickers: (of) => of.tickers(),
    book: (of, market) => of.book(market),
    trades: (of, market) => of.trades(market),
    fundingRates: (of) => of.fundingRates(),
    pastFundingRates: (of, market) => of.pastFundingRates(market),
    openInterest: (of, market) => of.openInterest(market),
    pastOpenInterest: (of, market) => of.pastOpenInterest(market),
  }
const watches: Record<
  Watched,
  (of: Exchange, market: Market, on: (state: StreamState) => void) => () => void
> = {
  watchCandles: (of, market, on) =>
    of.watchCandles(market, of.timeframes[0], nobody, on),
  watchTicker: (of, market, on) => of.watchTicker(market, nobody, on),
  watchTrades: (of, market, on) => of.watchTrades(market, nobody, on),
  watchBook: (of, market, on) => of.watchBook(market, nobody, on),
}

/** What it says when there is no way, and not when nobody answers. */
const isNo = (error: unknown): boolean =>
  isExchangeError(error) &&
  (error.kind === 'refused' || error.kind === 'needs-app')

/**
 * What an exchange really does, on an internet where nobody answers: whether it
 * goes and asks, or says at once that there is no such thing.
 */
async function tried(kit: (typeof EVERY)[number], isWebPage: boolean) {
  const open: Array<Exchange> = []
  const opened = () => {
    const net = new FakeNet()
    const network = { ...net.network, isWebPage }
    const exchange = createExchange(kit.file, { network })
    open.push(exchange)
    return exchange
  }
  // Only a contract is held open, or pays for being held.
  const contract: Market = kit.file.kinds.includes('perp')
    ? { ...kit.market, kind: 'perp', settle: kit.market.quote }
    : kit.market
  const found: Partial<Record<keyof Abilities, boolean>> = {}
  await Promise.all([
    ...Object.entries(asks).map(async ([name, ask]) => {
      const why = await Promise.race([
        ask(opened(), contract).then(nobody, (no) => no),
        // Some wait for a socket that never says anything here.
        wait(60),
      ])
      found[name as Asked] = !isNo(why)
    }),
    ...Object.entries(watches).map(async ([name, watch]) => {
      const states: Array<StreamState> = []
      watch(opened(), kit.market, (state) => states.push(state))
      await wait(60)
      const last = states.at(-1)
      found[name as Watched] = !(last?.is === 'refused' && isNo(last.error))
    }),
  ])
  const { has } = opened()
  for (const each of open) each.close()
  return { found, has }
}

describe('what an exchange says it can do', () => {
  for (const kit of EVERY) {
    for (const [where, isWebPage] of [
      ['an app', false],
      ['a web page', true],
    ] as const) {
      it(`is so at ${kit.file.name}, in ${where}`, async () => {
        const { found, has } = await tried(kit, isWebPage)
        const { connect, ...rest } = has
        // It comes to ask for one only when the first change of it is in.
        const later = isWebPage && kit.file === mexc ? { watchBook: false } : {}
        expect(rest).toEqual({ ...found, ...later } as never)
        const { file, account } = kit
        const isBarred = file.needsApp ?? account.needsApp?.(LIVE)
        expect(connect).toBe(!(isWebPage && isBarred))
      })
    }
  }
})
