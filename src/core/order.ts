// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Reads an order before it goes anywhere. Whatever is missing, unclear or not
 * what the exchange takes is a refusal with a sentence. Nothing is filled in
 * and nothing is rounded: an order that is almost right is another order.
 */

import {
  compare,
  decimal,
  divide,
  fitPrice,
  isMultiple,
  isPrice,
  minus,
  multiply,
  plus,
  readDecimal,
  writeDecimal,
} from './decimal'
import { rises } from './trigger'
import type {
  AccountFile,
  OrderOut,
  OrderShape,
  Trigger,
  TriggerKind,
} from '../format'
import type { Book, Market, Order, Side, StopAndTarget } from '../types'
import type { Decimal } from './decimal'

const ZERO = decimal(0)
const ONE = decimal(1)

const KNOWN = new Set([
  'clientOrderId',
  'mode',
  'market',
  'side',
  'type',
  'size',
  'price',
  'worstPrice',
  'postOnly',
  'reduceOnly',
  'trigger',
  'exits',
  'leverage',
])

export class UnclearOrder extends Error {}

const no = (why: string): never => {
  throw new UnclearOrder(why)
}

function above0(text: unknown, what: string): Decimal {
  const read = typeof text === 'string' ? readDecimal(text) : null
  if (!read || read.digits <= 0n) {
    return no(`${what} has to be a number above zero, as text`)
  }
  return read
}

function priceOf(text: unknown, what: string, market: Market): string {
  const price = above0(text, what)
  if (!isPrice(price, market.price)) {
    const { below } = market.price
    if (below !== undefined && compare(price, decimal(below)) >= 0) {
      no(
        `${what} of ${text} does not fit ${market.id}, where every price is below ${below}`,
      )
    }
    const near = fitPrice(price, market.price, 'near')
    const fits =
      compare(near, ZERO) > 0 ? near : fitPrice(price, market.price, 'up')
    no(
      `${what} of ${text} does not fit ${market.id}, ${writeDecimal(fits)} would`,
    )
  }
  return writeDecimal(price)
}

function sizeOf(
  size: Order['size'],
  market: Market,
): { size: string; isMoney: boolean } {
  const units = Object.keys(size ?? {})
  if (units.length !== 1) no('An order says its size in one unit')
  if ('money' in size) {
    return {
      size: writeDecimal(above0(size.money, 'The size')),
      isMoney: true,
    }
  }
  const step = decimal(market.size.step)
  const inCoins = 'coins' in size
  if (!inCoins && !('contracts' in size)) no(`No size comes in ${units[0]}`)
  const asked = above0(inCoins ? size.coins : size.contracts, 'The size')
  const per =
    inCoins && market.contractSize !== 1 ? decimal(market.contractSize) : null
  const smallest = per ? multiply(step, per) : step
  if (!isMultiple(asked, smallest)) {
    no(
      `${market.id} takes sizes in steps of ${writeDecimal(smallest)}, and ${writeDecimal(asked)} is none`,
    )
  }
  return {
    // A multiple of the step needs at most as many places as the step itself.
    size: writeDecimal(per ? divide(asked, per, step.places) : asked),
    isMoney: false,
  }
}

/** What is in one of these, and nothing that nobody would see was ignored. */
function pricesIn(
  given: StopAndTarget,
  what: string,
  market: Market,
): Record<TriggerKind, string | null> {
  const isOdd = (each: string): boolean => each !== 'stop' && each !== 'target'
  const odd = Object.keys(given).find(isOdd)
  if (odd !== undefined) {
    no(`${what} is a stop, a target or both, and has no ${odd}`)
  }
  const { stop, target } = given
  if (stop === undefined && target === undefined) {
    no(`${what} is a stop, a target or both, and here is neither`)
  }
  return {
    stop: stop === undefined ? null : priceOf(stop, 'A stop', market),
    target: target === undefined ? null : priceOf(target, 'A target', market),
  }
}

/** So much worse than this price, for whoever is on this side. */
export function worse(
  price: Decimal,
  side: Side,
  share: number,
  market: Market,
): string {
  const by = decimal(share)
  const times = side === 'buy' ? plus(ONE, by) : minus(ONE, by)
  return writeDecimal(fitPrice(multiply(price, times), market.price, 'near'))
}

const other = (side: Side): Side => (side === 'buy' ? 'sell' : 'buy')

export const shapeOf = (
  order: OrderOut,
  hasTrigger = order.trigger !== null,
): OrderShape => ({
  market: order.market,
  side: order.side,
  type: order.type,
  isMoney: order.isMoney,
  hasTrigger,
})

/** How far off the worst price is, for an order that has to say one. */
export const worstShareOf = (
  { worstPrice }: AccountFile,
  shape: OrderShape,
): AccountFile['worstPrice'] =>
  worstPrice?.for && !worstPrice.for(shape) ? undefined : worstPrice

/** What is missing from it is the worst price of a market order. */
export function readOrder(
  order: Order,
  market: Market,
  account: {
    mode: Order['mode']
    name: string
    file: AccountFile
    ownId: (id: string) => string
  },
): OrderOut {
  const { file, mode, name, ownId } = account
  for (const field of Object.keys(order)) {
    if (!KNOWN.has(field)) no(`An order has no field called ${field}`)
  }
  if (typeof order.clientOrderId !== 'string' || order.clientOrderId === '') {
    no('An order needs an id of its own, its clientOrderId')
  }
  if (order.mode !== mode) {
    no(
      order.mode === 'live' || order.mode === 'paper'
        ? `This order is for a ${order.mode} account, and this account is ${mode}`
        : 'An order says whether it is live or paper',
    )
  }
  if (order.side !== 'buy' && order.side !== 'sell') {
    no('An order buys or sells')
  }
  const { side, type, trigger, exits } = order
  const { reduceOnly = false } = order
  const out: OrderOut = {
    id: ownId(order.clientOrderId),
    at: Date.now(),
    market,
    side,
    type,
    ...sizeOf(order.size, market),
    price: null,
    worth: null,
    gets: null,
    postOnly: false,
    reduceOnly,
    trigger: null,
    otherTrigger: null,
    exits: [],
    leverage: null,
  }
  const shape = shapeOf(out, trigger !== undefined)
  const worst = worstShareOf(file, shape)
  if (out.isMoney && !file.takesMoney?.(shape)) {
    no(`${name} takes no size in money for this order`)
  }
  if (market.kind !== 'perp') {
    const here = market.kind === 'spot' ? 'spot' : 'an outcome'
    if (reduceOnly)
      no(`Only a position can be made smaller, and ${here} has none`)
    if (order.leverage !== undefined) {
      no(`Only a position has leverage, and ${here} has none`)
    }
  }

  if (type === 'limit') {
    if ('worstPrice' in order) no('Only a market order has a worst price')
    out.price = priceOf(order.price, 'A limit price', market)
    out.postOnly = order.postOnly ?? false
  } else if (type === 'market') {
    if ('price' in order || 'postOnly' in order) {
      no('A market order has no price of its own')
    }
    if (file.onlyLimits) {
      no(`${name} takes limit orders only. Give this one a price`)
    }
    if (order.worstPrice !== undefined) {
      if (!worst && !file.walksBook) no(`${name} takes no worst price`)
      out.price = priceOf(order.worstPrice, 'A worst price', market)
    }
  } else no('An order is a market or a limit order')

  if (trigger) {
    if (file.noTriggers) no(`${name} takes no stop or target`)
    const { stop, target } = pricesIn(trigger, 'A trigger', market)
    const isPair = stop !== null && target !== null
    if (file.triggersClose && market.kind === 'perp' && !reduceOnly) {
      no(
        `${name} only takes a stop or a target that closes a position. Make it reduce-only`,
      )
    }
    if (out.postOnly) no('An order that waits for a trigger is not post only')
    const { triggersAreLimits: areLimits } = file
    if (
      (areLimits === true || areLimits === side) &&
      type === 'market' &&
      !isPair
    ) {
      no(
        `${name} takes no stop or target that ${areLimits === true ? 'goes' : 'buys'} at market. Give it a limit price`,
      )
    }
    if (isPair) {
      if (!file.takesPairs) no(`${name} takes no stop and target as one order`)
      if (type !== 'market') {
        no('A stop and a target as one order both wait, and go at market')
      }
      const isUp = compare(decimal(target), decimal(stop)) > 0
      if (isUp !== (side === 'sell')) {
        no('A stop and a target are on both sides of the price')
      }
      out.otherTrigger = { kind: 'target', price: target }
    }
    out.trigger =
      stop === null
        ? { kind: 'target', price: target as string }
        : { kind: 'stop', price: stop }
    if (type === 'market' && out.price === null && worst) {
      const at = decimal(out.trigger.price)
      out.price = worse(at, side, worst.trigger, market)
    }
  }

  if (exits) {
    if (trigger || reduceOnly) {
      no('A stop and a target go along with an order that opens')
    }
    if (!file.takesExits?.(shape)) {
      no(`${name} takes no stop or target along with this order`)
    }
    const prices = pricesIn(exits, 'What closes a position', market)
    for (const kind of ['target', 'stop'] as const) {
      const price = prices[kind]
      if (price === null) continue
      out.exits.push({
        kind,
        trigger: price,
        price: worst
          ? worse(decimal(price), other(side), worst.trigger, market)
          : null,
      })
    }
  }
  return out
}

/** Between the best of both sides, or the best there is. */
function middleOf({ bids: [bid], asks: [ask] }: Book): Decimal | null {
  const best = bid ?? ask
  if (!best) return null
  return divide(plus(decimal(best[0]), decimal((ask ?? best)[0])), decimal(2))
}

/** The worst price for a market order, from the book as it is now. */
export function worstFromBook(
  book: Book,
  side: Side,
  share: number,
  market: Market,
): string {
  const others = side === 'buy' ? book.asks : book.bids
  const middle = middleOf(book)
  if (others.length === 0 || !middle) {
    return no(
      `Nobody ${side === 'buy' ? 'sells' : 'buys'} ${market.id} right now`,
    )
  }
  return worse(middle, side, share, market)
}

/**
 * How far a market order may go and what a purchase comes to, from the book as
 * it is now. A worst price somebody gave stays as it is.
 */
export function walk(
  book: Book,
  { market, side, size, isMoney, price }: OrderOut,
  reach: (best: number) => number,
): Pick<OrderOut, 'price' | 'worth' | 'gets'> {
  const isBuy = side === 'buy'
  const levels = isBuy ? book.asks : book.bids
  const nobody = (where: string) =>
    no(`Nobody ${isBuy ? 'sells' : 'buys'} ${market.id} ${where}`)
  if (levels.length === 0) return nobody('right now')
  const [[best]] = levels
  const by = decimal(reach(best))
  const last = price
    ? decimal(price)
    : (isBuy ? plus : minus)(decimal(best), by)
  let left = decimal(size)
  if (!isMoney && market.contractSize !== 1) {
    left = multiply(left, decimal(market.contractSize))
  }
  let worth = ZERO
  let gets = ZERO
  let end: Decimal | null = null
  // Best first. Stop at the first price out of reach or the last level needed.
  for (const [at, there] of levels) {
    const level = decimal(at)
    const off = compare(level, last)
    if (isBuy ? off > 0 : off < 0) break
    end = level
    const available = decimal(there)
    const has = isMoney ? multiply(level, available) : available
    const isEnough = compare(has, left) >= 0
    if (isBuy) {
      const taken = isEnough ? left : has
      worth = plus(worth, isMoney ? taken : multiply(taken, level))
      gets = plus(gets, isMoney ? divide(taken, level) : taken)
    }
    if (isEnough) break
    left = minus(left, has)
  }
  if (!end) return nobody(`at ${price} or better`)
  const fits =
    compare(last, ZERO) > 0
      ? fitPrice(last, market.price, isBuy ? 'down' : 'up')
      : ZERO
  return {
    // Past the end of what a price can be, the last one it needs will do.
    price: writeDecimal(
      compare(fits, ZERO) > 0 && isPrice(fits, market.price) ? fits : end,
    ),
    worth: isBuy ? writeDecimal(worth) : null,
    gets: isBuy ? writeDecimal(gets) : null,
  }
}

/**
 * A trigger whose price was passed already would wait for the way back at an
 * exchange that is not told which way it is meant.
 */
export function notPassed(
  { market, side }: Pick<OrderOut, 'market' | 'side'>,
  trigger: Trigger,
  book: Book,
): void {
  const middle = middleOf(book)
  if (!middle) {
    return no(`Nobody trades ${market.id} right now, so no trigger can be set`)
  }
  const isAhead = compare(decimal(trigger.price), middle) > 0
  if (isAhead !== rises(side, trigger)) {
    no(
      `The price of ${market.id} is ${writeDecimal(middle)} and past ${trigger.price} already`,
    )
  }
}
