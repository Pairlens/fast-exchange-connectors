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

  /**
   * Once opened, use the account directly. The initial request still
   * shares the one promise with anybody else who asks in the meantime.
   */
  const call =
    <A extends unknown[], T>(
      method: (of: Account) => (...args: A) => Promise<T>,
      failed?: (error: unknown) => T,
    ) =>
    async (...args: A): Promise<T> => {
      let of: Account
      try {
        of = found && !closed ? found : await account()
      } catch (error) {
        if (failed) return failed(error)
        throw error
      }
      return method(of).apply(of, args)
    }

  // An order cannot have left if opening the account failed.
  const refused = (error: unknown) => ({
    state: 'refused' as const,
    error: isExchangeError(error) ? error : options.odd(error),
  })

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
    check: call((of) => of.check),
    placeOrder: call((of) => of.placeOrder, refused),
    checkOrder: call((of) => of.checkOrder),
    cancelOrder: call((of) => of.cancelOrder, refused),
    order: call((of) => of.order),
    openOrders: call((of) => of.openOrders),
    pastOrders: call((of) => of.pastOrders),
    balances: call((of) => of.balances),
    positions: call((of) => of.positions),
    leverage: call((of) => of.leverage),
    setLeverage: call((of) => of.setLeverage),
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
