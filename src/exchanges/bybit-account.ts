// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Accounts and orders at ByBit, for coins and for futures.
 *
 * What is not obvious about it:
 * - One account holds the money for both, and one key opens both.
 * - "Yes" to an order only means that it arrived. Whether it stands is told on
 *   the account's socket a moment later, a refusal too.
 * - The size of a market order for coins is money when it buys, unless the
 *   order says otherwise. The oldest kind of account, "classic", does not read
 *   that: 1000 DOGE would be DOGE for 1000 USDT. So those are not taken here.
 *   ByBit upgrades them for free and opens no new ones.
 * - A stop loss or a take profit on coins sets the coins aside. Its other kind
 *   of order with a trigger does not.
 * - Only a limit order for coins takes a stop and a target along. For futures
 *   every order does, and they are for what it fills, not for the position.
 * - Orders that wait keep their number when their trigger goes off.
 * - An order that is over goes from the first list to the second, and there one
 *   that was cancelled has to be asked for by that word. After a day it is
 *   gone.
 * - Whether positions share the money of the account is a setting of the whole
 *   account.
 * - A list of futures wants to know which dollar they are settled in.
 */

import { oneCode } from '../core/broker'
import { compare, decimal, minus, writeDecimal } from '../core/decimal'
import { signHex } from '../core/hmac'
import { cancelById } from '../core/cancel'
import { signedHeaders } from '../core/headers'
import { simpleJson } from '../core/json'
import { fitId } from '../core/own-id'
import {
  PING,
  above0,
  get,
  isPong,
  pages,
  plain,
  sideOf,
  socketOf,
  spell,
} from './bybit-shared'
import type {
  AccountFile,
  ApiKey,
  Ask,
  News,
  OrderNews,
  PositionNews,
  Signature,
  SocketRule,
  Trigger,
  Where,
} from '../format'
import type { Balance, Key, OrderState } from '../types'
import type { Category, Fields } from './bybit-shared'

type BybitOrder = {
  orderId: string
  orderLinkId: string
  symbol: string
  side: 'Buy' | 'Sell'
  orderType: 'Market' | 'Limit'
  price: string
  qty: string
  /** What `qty` is in, of a market order for coins. */
  marketUnit?: string
  orderStatus: string
  cancelType: string
  rejectReason: string
  avgPrice: string
  cumExecQty: string
  cumFeeDetail?: Record<string, string> | null
  stopOrderType: string
  triggerPrice: string
  triggerDirection: number
  /** What it cost when it was placed: one name for coins, one for the rest. */
  basePrice?: string
  lastPriceOnCreated?: string
  reduceOnly: boolean
  createdTime: string
  updatedTime: string
}
type BybitPosition = {
  symbol: string
  side: 'Buy' | 'Sell' | ''
  size: string
  avgPrice: string
  markPrice: string
  liqPrice: string
  leverage: string
  unrealisedPnl: string
  positionValue: string
  positionIM: string
  positionMM: string
}
type BybitMoney = {
  coin: string
  equity: string
  walletBalance: string
  locked: string
  bonus: string
  totalPositionIM: string
  totalOrderIM: string
}

// Orders

const STATES: Record<string, OrderState> = {
  Filled: 'filled',
  Cancelled: 'cancelled',
  PartiallyFilledCanceled: 'cancelled',
  Deactivated: 'cancelled',
  Rejected: 'refused',
}

const RISES = 1
const FALLS = 2

/** 1 for one that waits for a higher price, 2 for a lower one. */
function directionOf(raw: BybitOrder): number {
  if (raw.triggerDirection) return raw.triggerDirection
  const then = Number(raw.basePrice || raw.lastPriceOnCreated)
  if (!(then > 0)) return 0
  return Number(raw.triggerPrice) > then ? RISES : FALLS
}

function triggerOf(raw: BybitOrder): Trigger | null {
  const { stopOrderType: type, triggerPrice } = raw
  if (above0(triggerPrice) === null) return null
  const losing = raw.side === 'Sell' ? FALLS : RISES
  const isTarget =
    type.endsWith('TakeProfit') ||
    (!/^(Partial)?StopLoss$|^Trailing/.test(type) &&
      ![0, losing].includes(directionOf(raw)))
  return { kind: isTarget ? 'target' : 'stop', price: plain(triggerPrice) }
}

/** These are for whatever the position is by then. */
const WHOLE = new Set(['TakeProfit', 'StopLoss', 'TrailingStop'])

const NO_REASON = new Set(['', 'EC_NoError', 'UNKNOWN', 'CancelByUser'])

function feeOf({ cumFeeDetail }: BybitOrder): OrderNews['fee'] {
  const paid = Object.entries(cumFeeDetail ?? {}).filter(
    ([, amount]) => Number(amount) !== 0,
  )
  // Paid in two currencies it is not one amount.
  if (paid.length !== 1) return null
  const [[currency, amount]] = paid
  return { amount: plain(amount), currency }
}

function order(raw: BybitOrder, category: Category): OrderNews {
  const isMarket = raw.orderType === 'Market'
  const filled = plain(raw.cumExecQty || '0')
  const state = STATES[raw.orderStatus] ?? 'open'
  // Money is what a purchase is in when nobody says.
  const isMoney =
    category === 'spot' &&
    isMarket &&
    (raw.marketUnit || (raw.side === 'Buy' ? 'quoteCoin' : 'baseCoin')) ===
      'quoteCoin'
  return {
    id: raw.orderId,
    ownId: raw.orderLinkId || undefined,
    marketId: raw.symbol,
    side: sideOf(raw.side),
    type: isMarket ? 'market' : 'limit',
    price: isMarket ? null : plain(raw.price),
    trigger: triggerOf(raw),
    // One in money has no size in coins until it has bought some.
    size: isMoney ? filled : plain(raw.qty),
    filled,
    averagePrice: above0(raw.avgPrice) === null ? null : plain(raw.avgPrice),
    fee: feeOf(raw),
    reduceOnly: raw.reduceOnly,
    wholePosition: WHOLE.has(raw.stopOrderType),
    state,
    why:
      state === 'cancelled' || state === 'refused'
        ? ([raw.rejectReason, raw.cancelType].find(
            (word) => !NO_REASON.has(word),
          ) ?? null)
        : null,
    createdAt: Number(raw.createdTime),
    updatedAt: Number(raw.updatedTime),
  }
}

// The account's socket

export const accountSocket = (category: Category): SocketRule => ({
  url: socketOf(category, 'private'),
  ping: PING,
  signIn: (key, at) => {
    const until = at + 10_000
    const signature = signHex(key, `GET/realtime${until}`)
    return JSON.stringify({ op: 'auth', args: [key.apiKey, until, signature] })
  },
  join: spell('subscribe'),
  leave: spell('unsubscribe'),
  read: (frame): Array<News> => {
    const { op, success, topic, req_id: on, ret_msg: said, data } = frame
    if (isPong(frame)) return ['pong']
    if (topic) {
      return [
        {
          on: topic,
          orders: data.map((raw: BybitOrder) => order(raw, category)),
        },
      ]
    }
    if (op === 'auth') return [success ? 'ready' : { denied: said }]
    if (op !== 'subscribe') return []
    return [success ? { on, joined: true } : { on, refused: said }]
  },
})

// Requests

/** How long after we sent it a request may still arrive. */
const LATE_MS = 5_000

function sign(
  { to, headers, body }: Ask<unknown>,
  key: Key,
  at: number,
  { broker }: Where,
): Signature {
  const said = body ?? to.split('?')[1] ?? ''
  const signature = signHex(key, `${at}${key.apiKey}${LATE_MS}${said}`)
  const auth: Record<string, string> = {
    'X-BAPI-API-KEY': key.apiKey,
    'X-BAPI-TIMESTAMP': String(at),
    'X-BAPI-RECV-WINDOW': String(LATE_MS),
    'X-BAPI-SIGN': signature,
  }
  // No web page may set the other name it takes for this, which is Referer.
  if (broker) auth['X-Referer'] = broker.code
  return { to, body, headers: signedHeaders(headers, auth) }
}

const own = <T>(
  path: string,
  about: Fields,
  read: (result: any) => T,
): Ask<T> => ({ ...get(path, about, read), signed: true })

const ownPages = <T>(
  path: string,
  about: Fields & { limit: number },
  read: (all: Array<any>) => T,
): Ask<T> => ({ ...pages(path, about, read), signed: true })

/** Something that changes the account. */
const act = <T>(
  to: string,
  about: Record<string, unknown> | string,
  read: (result: any) => T,
): Ask<T> => ({
  to,
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof about === 'string' ? about : JSON.stringify(about),
  read: ({ result }) => read(result),
  signed: true,
  urgent: true,
})

const done = () => {}
const placed = ({ orderId }: { orderId: string }) => ({ id: orderId })
const DOLLARS = ['USDT', 'USDC']
/** Where an order for coins may be. Futures have one place for all of them. */
const PLACES = ['Order', 'tpslOrder', 'StopOrder']
const OVER = 'Cancelled,Rejected,Deactivated'

const position =
  (isolated: boolean) =>
  (raw: BybitPosition): PositionNews => {
    const size = Number(raw.size)
    const mark = above0(raw.markPrice)
    return {
      marketId: raw.symbol,
      side: raw.side === 'Buy' ? 'long' : 'short',
      size,
      entry: above0(raw.avgPrice),
      mark,
      liquidation: above0(raw.liqPrice),
      leverage: above0(raw.leverage),
      isolated,
      profit: Number(raw.unrealisedPnl),
      // Its own number is what the position was worth when it was opened.
      worth: mark === null ? above0(raw.positionValue) : size * mark,
      margin: above0(raw.positionIM),
      maintenance: above0(raw.positionMM),
    }
  }

/**
 * What is left of one currency. A loss that is not cashed in yet is not there to
 * spend, and neither is a profit. What it lends out on the rest of the account
 * is between ByBit and its customer.
 */
function balance(raw: BybitMoney): Balance {
  const total = decimal(raw.equity)
  const wallet = decimal(raw.walletBalance)
  let left = compare(total, wallet) < 0 ? total : wallet
  for (const held of [
    raw.locked,
    raw.bonus,
    raw.totalPositionIM,
    raw.totalOrderIM,
  ]) {
    if (held && held !== '0') left = minus(left, decimal(held))
  }
  return {
    currency: raw.coin,
    total: writeDecimal(total),
    available: left.digits > 0n ? writeDecimal(left) : '0',
  }
}

const isolatedNow = own(
  '/account/info',
  {},
  ({ marginMode }: { marginMode: string }) => marginMode === 'ISOLATED_MARGIN',
)

export function bybitAccount(category: Category): AccountFile<ApiKey, 'code'> {
  const isSpot = category === 'spot'
  const cancelAt = (symbol: string, orderId: string, orderFilter?: string) =>
    act(
      '/v5/order/cancel',
      isSpot &&
        orderFilter === 'Order' &&
        simpleJson(symbol) &&
        simpleJson(orderId)
        ? `{"category":"spot","symbol":"${symbol}","orderId":"${orderId}","orderFilter":"Order"}`
        : { category, symbol, orderId, orderFilter },
      done,
    )
  const topic = `order.${category}`
  const orders = (all: Array<BybitOrder>) =>
    all.map((raw) => order(raw, category))
  const flat = {
    read: (all: Array<Array<OrderNews>>) => all.flat(),
  }
  return {
    keyFields: ['apiKey', 'secret'],
    checkKey: () =>
      own('/user/query-api', {}, ({ uta }: { uta: number }) =>
        uta === 0
          ? 'This is a classic ByBit account, and only unified trading accounts work here. ByBit upgrades it for free'
          : null,
      ),
    checkFirst: ({ type }) => isSpot && type === 'market',
    broker: oneCode,
    sign,

    // 36 letters, digits, dashes and lines.
    ownId: (id) => fitId(id, /^[\w-]{1,36}$/),
    takesMoney: ({ type }) => isSpot && type === 'market',
    takesExits: ({ type }) => !isSpot || type === 'limit',

    place: (out) => {
      const isLimit = out.type === 'limit'
      const {
        side,
        trigger,
        exits,
        id,
        size,
        price,
        market: { id: symbol },
      } = out
      if (
        isSpot &&
        !trigger &&
        !exits.length &&
        !out.reduceOnly &&
        simpleJson(symbol) &&
        simpleJson(id) &&
        simpleJson(size) &&
        (!isLimit || simpleJson(price))
      ) {
        const start = `{"category":"spot","symbol":"${symbol}","side":"${side === 'buy' ? 'Buy' : 'Sell'}",`
        const body = isLimit
          ? `${start}"orderType":"Limit","qty":"${size}","price":"${price}","timeInForce":"${out.postOnly ? 'PostOnly' : 'GTC'}","orderLinkId":"${id}"}`
          : `${start}"orderType":"Market","qty":"${size}","marketUnit":"${out.isMoney ? 'quoteCoin' : 'baseCoin'}","orderLinkId":"${id}"}`
        return act('/v5/order/create', body, placed)
      }
      const body: Record<string, unknown> = {
        category,
        symbol,
        side: side === 'buy' ? 'Buy' : 'Sell',
        orderType: isLimit ? 'Limit' : 'Market',
        qty: size,
      }
      if (isSpot && !isLimit)
        body.marketUnit = out.isMoney ? 'quoteCoin' : 'baseCoin'
      if (isLimit) {
        body.price = price
        body.timeInForce = out.postOnly ? 'PostOnly' : 'GTC'
      }
      if (out.reduceOnly) body.reduceOnly = true
      if (trigger) {
        body.triggerPrice = trigger.price
        body.triggerDirection =
          (trigger.kind === 'stop') === (side === 'sell') ? FALLS : RISES
        if (isSpot) body.orderFilter = 'tpslOrder'
      }
      if (exits.length) {
        const target = exits.find((each) => each.kind === 'target')?.trigger
        const stop = exits.find((each) => each.kind === 'stop')?.trigger
        if (target) {
          body.takeProfit = target
          body.tpOrderType = 'Market'
        }
        if (stop) {
          body.stopLoss = stop
          body.slOrderType = 'Market'
        }
        // Only what this order fills. The position may have exits of its own.
        if (!isSpot) body.tpslMode = 'Partial'
      }
      body.orderLinkId = id
      return act('/v5/order/create', body, placed)
    },
    cancel: isSpot
      ? cancelById(
          PLACES.map((place) => (symbol, id) => cancelAt(symbol, id, place)),
        )
      : ({ id: symbol }, id) => [cancelAt(symbol, id)],
    order: ({ id: symbol }, which) => {
      const about = {
        category,
        symbol,
        ...('id' in which
          ? { orderId: which.id }
          : { orderLinkId: which.ownId }),
      }
      const read = ({ list }: { list: Array<BybitOrder> }) =>
        orders(list).at(0) ?? null
      return [
        own('/order/realtime', about, read),
        own('/order/history', about, read),
        own('/order/history', { ...about, orderStatus: OVER }, read),
      ]
    },
    openOrders: () => ({
      asks: (isSpot ? [undefined] : DOLLARS).map((settleCoin) =>
        ownPages(
          '/order/realtime',
          { category, settleCoin, limit: 50 },
          orders,
        ),
      ),
      ...flat,
    }),
    pastOrders: () => ({
      asks: [undefined, OVER].map((orderStatus) =>
        own(
          '/order/history',
          { category, orderStatus, limit: 50 },
          ({ list }) => orders(list),
        ),
      ),
      ...flat,
    }),
    watch: () => [{ name: topic, ask: topic, socket: 'account' }],

    balances: () => ({
      asks: [
        own(
          '/account/wallet-balance',
          { accountType: 'UNIFIED' },
          ({ list }: { list: Array<{ coin: Array<BybitMoney> }> }) =>
            list
              .flatMap(({ coin }) => coin)
              .filter(({ equity }) => Number(equity) !== 0)
              .map(balance),
        ),
      ],
      read: ([all]: [Array<Balance>]) => all,
    }),
    ...(isSpot
      ? {}
      : {
          positions: () => ({
            asks: [
              isolatedNow,
              ...DOLLARS.map((settleCoin) =>
                ownPages(
                  '/position/list',
                  { category, settleCoin, limit: 200 },
                  (all: Array<BybitPosition>) =>
                    all.filter(({ size }) => Number(size) > 0),
                ),
              ),
            ],
            read: ([isolated, ...held]: [
              boolean,
              ...Array<Array<BybitPosition>>,
            ]) => held.flat().map(position(isolated)),
          }),
          isolatesAll: true,
          leverage: ({ id: symbol }) => ({
            asks: [
              isolatedNow,
              // Nothing is said where the whole account is margined as one, and
              // then ByBit refuses to change it, with its own words.
              own('/position/list', { category, symbol }, ({ list }) =>
                Number(list[0].leverage),
              ),
            ],
            read: ([isolated, times]: [boolean, number]) => ({
              times,
              isolated,
            }),
          }),
          setLeverage: ({ id: symbol }, { times }) => [
            act(
              '/v5/position/set-leverage',
              {
                category,
                symbol,
                buyLeverage: String(times),
                sellLeverage: String(times),
              },
              () => {},
            ),
          ],
        }),
  }
}
