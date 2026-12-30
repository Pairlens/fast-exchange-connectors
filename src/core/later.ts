// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * An account the exchange has to be asked about before it can be used: which of
 * two kinds it is, or what its number is.
 *
 * That is asked before the first thing somebody wants from it. Once it is
 * known, this is that account and nothing more.
 */

import { isExchangeError } from '../errors'
import { orComplain, starting, turnOf } from './hears'
import { keepAsking } from './watch'
import type { ExchangeError } from '../errors'
import type { Account } from './account'
import type { Stop } from './exchange'
import type { Hear, HearState } from './watch'

export type LaterOptions = {
  mode: Account['mode']
  /** Asks, and opens it. */
  open: () => Promise<Account>
  /** What is said to whoever comes after `close`. */
  closed: () => ExchangeError
  /** For something that went wrong and is no answer of the exchange. */
  odd: (cause: unknown) => ExchangeError
  onError?: (error: ExchangeError) => void
  onClose: () => void
}

export function createLater(options: LaterOptions): Account {
  let found: Account | null = null
  let asking: Promise<Account> | null = null
  let closed = false

  /** Asked once, and again only when nobody could say. */
  const account = (): Promise<Account> => {
    if (closed) return Promise.reject(options.closed())
    if (found) return Promise.resolve(found)
    asking ??= options
      .open()
      .then((opened) => {
        if (closed) {
          opened.close()
          throw options.closed()
        }
        found = opened
        return opened
      })
      .finally(() => (asking = null))
    return asking
  }

  const orRefused = async <T>(
    ask: (of: Account) => Promise<T>,
  ): Promise<T | { state: 'refused'; error: ExchangeError }> => {
    let of: Account
    try {
      of = await account()
    } catch (error) {
      return {
        state: 'refused',
        error: isExchangeError(error) ? error : options.odd(error),
      }
    }
    return ask(of)
  }

  const watch = <T>(
    listen: (of: Account) => (hear: Hear<T>, onState?: HearState) => Stop,
    hear: Hear<T>,
    onState?: HearState,
  ): Stop => {
    if (found) return listen(found)(hear, onState)
    const say = starting(orComplain(onState, options.onError))
    let isOver = false
    queueMicrotask(() => {
      if (!isOver) say({ is: 'starting' })
    })
    let stop = keepAsking(account, {
      got: (of) => {
        stop = listen(of)(hear, say)
      },
      failed: (error, retryInMs) =>
        say(
          turnOf(
            isExchangeError(error) ? error : options.odd(error),
            retryInMs,
          ),
        ),
    })
    return () => {
      isOver = true
      stop()
    }
  }

  return {
    mode: options.mode,
    check: async () => (await account()).check(),
    placeOrder: (order) => orRefused((of) => of.placeOrder(order)),
    checkOrder: async (order) => (await account()).checkOrder(order),
    cancelOrder: (market, which) =>
      orRefused((of) => of.cancelOrder(market, which)),
    order: async (...args) => (await account()).order(...args),
    openOrders: async () => (await account()).openOrders(),
    pastOrders: async (market) => (await account()).pastOrders(market),
    balances: async () => (await account()).balances(),
    positions: async () => (await account()).positions(),
    leverage: async (market) => (await account()).leverage(market),
    setLeverage: async (...args) => (await account()).setLeverage(...args),
    watchOrders: (hear, onState) =>
      watch((of) => of.watchOrders, hear, onState),
    watchBalances: (hear, onState) =>
      watch((of) => of.watchBalances, hear, onState),
    close: () => {
      if (closed) return
      closed = true
      found?.close()
      options.onClose()
    },
  }
}
