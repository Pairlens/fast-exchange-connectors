// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Accounts and orders on Binance spot, and on Binance.US.
 *
 * What is not obvious about it:
 * - What happens to an account is told on another socket than prices are, one
 *   that takes requests. The request that listens carries the signature.
 * - Numbers of orders are only its own within a market.
 * - A stop loss and a take profit on the same coins are two orders here that
 *   end each other. The target of the two waits as an ordinary limit order,
 *   because an account may have five waiting orders on a market, and that one
 *   does not count. The stop is the one we go by, and cancelling it takes both.
 * - A market order can be in money when it is not waiting for a trigger.
 * - Orders that are over are told of one market at a time.
 * - The commission of an order is said trade by trade, and may be in BNB.
 * - A web page may not send it a key: a request with one is stopped by the
 *   browser, because Binance does not say that it may come.
 */

import { AMOUNT, decimal, plus, quotient, writeDecimal } from '../core/decimal'
import { signHex } from '../core/hmac'
import {
  above0,
  named,
  act,
  own,
  broker,
  ownId,
  plain,
  priceOrNull,
  sideOf,
  signed,
  stateOf,
} from './binance-shared'
import type {
  AccountFile,
  ApiKey,
  Fill,
  News,
  OrderNews,
  OrderOut,
  SocketRule,
  Trigger,
} from '../format'

type BinanceOrder = {
  symbol: string
  orderId: number | string
  /** -1 for one that stands alone. */
  orderListId: number
  clientOrderId: string
  price: string
  origQty: string
  executedQty: string
  cummulativeQuoteQty: string
  status: string
  type: string
  side: 'BUY' | 'SELL'
  stopPrice: string
  time: number
  updateTime: number
}
type BinanceReport = {
  e: 'executionReport'
  s: string
  c: string
  /** What a cancel was about, whose own id is in `c`. */
  C: string
  S: 'BUY' | 'SELL'
  o: string
  q: string
  p: string
  P: string
  g: number
  x: string
  X: string
  r: string
  i: number | string
  l: string
  z: string
  Z: string
  L: string
  n: string | null
  N: string | null
  T: number
  t: number | string
  O: number
}

/** How many places the price of an order that filled in parts gets. */
const PLACES = 12

function triggerOf(type: string, at: string): Trigger | null {
  const price = priceOrNull(at)
  if (price === null) return null
  if (type.startsWith('STOP_LOSS')) return { kind: 'stop', price }
  return type.startsWith('TAKE_PROFIT') ? { kind: 'target', price } : null
}

// The filled quantity also sets the average price. Read it only once.
function placed(
  raw: Pick<BinanceOrder, 'executedQty' | 'cummulativeQuoteQty' | 'orderId'>,
) {
  const { executedQty, cummulativeQuoteQty, orderId } = raw
  if (executedQty === '0') return { id: String(orderId), filled: '0' }
  const size = decimal(executedQty)
  const id = String(orderId)
  const filled =
    typeof executedQty === 'string' && AMOUNT.test(executedQty)
      ? executedQty
      : writeDecimal(size)
  return above0(executedQty) && above0(cummulativeQuoteQty)
    ? {
        id,
        filled,
        averagePrice: quotient(decimal(cummulativeQuoteQty), size, PLACES),
      }
    : { id, filled }
}

/** What both ways of telling an order have in common. */
function order(
  raw: Pick<
    BinanceOrder,
    | 'symbol'
    | 'orderListId'
    | 'price'
    | 'origQty'
    | 'executedQty'
    | 'cummulativeQuoteQty'
    | 'status'
    | 'type'
    | 'side'
    | 'stopPrice'
  > & { orderId: number | string },
): Omit<OrderNews, 'ownId'> {
  const { type } = raw
  const isMarket = !type.includes('LIMIT')
  const { id, filled, averagePrice } = placed(raw)
  const trigger = triggerOf(type, raw.stopPrice)
  return {
    id,
    marketId: raw.symbol,
    side: sideOf(raw.side),
    type: isMarket ? 'market' : 'limit',
    price: isMarket ? null : plain(raw.price),
    trigger,
    paired: Number(raw.orderListId) >= 0,
    // One in money has no size in coins until it has bought some.
    size: above0(raw.origQty) ? plain(raw.origQty) : filled,
    filled,
    averagePrice: averagePrice ?? null,
    reduceOnly: false,
    wholePosition: false,
    state: stateOf(raw.status),
  }
}

const listed = (raw: BinanceOrder): OrderNews => ({
  ...order(raw),
  ownId: raw.clientOrderId || undefined,
  createdAt: raw.time,
  updatedAt: raw.updateTime,
})

const NO_REASON = 'NONE'

function report(raw: BinanceReport): OrderNews {
  // A cancel is a request with an id of its own.
  const ownId = raw.x === 'CANCELED' && raw.C ? raw.C : raw.c
  return {
    ...order({
      symbol: raw.s,
      orderId: raw.i,
      orderListId: raw.g,
      price: raw.p,
      origQty: raw.q,
      executedQty: raw.z,
      cummulativeQuoteQty: raw.Z,
      status: raw.X,
      type: raw.o,
      side: raw.S,
      stopPrice: raw.P,
    }),
    ownId: ownId || undefined,
    why: raw.r && raw.r !== NO_REASON ? raw.r : null,
    createdAt: raw.O,
    updatedAt: raw.T,
  }
}

const fill = (raw: BinanceReport): Fill => ({
  id: String(raw.t),
  orderId: String(raw.i),
  ownId: null,
  marketId: raw.s,
  side: sideOf(raw.S),
  price: raw.L,
  size: raw.l,
  fee: raw.n && raw.N ? { amount: plain(raw.n), currency: raw.N } : null,
  ts: raw.T,
})

// The account's socket

const ACCOUNT = 'account'
const SIGN_IN = 'in'
const JOINED = 'joined'
const PING = 'ping'

type BinanceAnswer = {
  id?: string
  status?: number
  error?: { code: number; msg: string }
  event?: { e: string }
}

const request = (id: string, method: string, params?: object): string =>
  JSON.stringify({ id, method, params })

/** What it says by itself. The rest of it is about money, and we ask for that. */
function event(raw: { e: string }): Array<News> {
  switch (raw.e) {
    case 'executionReport': {
      const told = raw as BinanceReport
      return [
        {
          on: ACCOUNT,
          orders: [report(told)],
          ...(told.x === 'TRADE' ? { fills: [fill(told)] } : {}),
        },
      ]
    }
    case 'eventStreamTerminated':
    case 'serverShutdown':
      return [{ lost: 'Binance ended this connection' }]
    default:
      return []
  }
}

export const accountSocket: SocketRule = {
  url: ({ paper, region }) =>
    paper
      ? 'wss://demo-ws-api.binance.com/ws-api/v3'
      : region?.toUpperCase() === 'US'
        ? 'wss://ws-api.binance.us/ws-api/v3'
        : 'wss://ws-api.binance.com/ws-api/v3',
  ping: { everyMs: 20_000, frame: () => request(PING, 'ping') },
  signIn: (key, at) => {
    const said = `apiKey=${key.apiKey}&timestamp=${at}`
    return request(SIGN_IN, 'userDataStream.subscribe.signature', {
      apiKey: key.apiKey,
      timestamp: at,
      signature: signHex(key, said),
    })
  },
  // Being let in is listening already. The answer to this says that it works.
  join: () => [request(JOINED, 'ping')],
  leave: () => [],
  read: ({ id, status, error, event: said }: BinanceAnswer) => {
    if (said) return event(said)
    switch (id) {
      case PING:
        return ['pong']
      case JOINED:
        return [{ on: ACCOUNT, joined: true }]
      case SIGN_IN:
        return status === 200
          ? ['ready']
          : [{ denied: `${error?.msg ?? status} (${error?.code ?? status})` }]
      default:
        return []
    }
  },
}

// Orders

// Both endpoints return the same list, under different request budgets.
function orders(
  path: string,
  fields: { symbol?: string; limit?: number },
  weight: number,
) {
  return {
    asks: [own(path, fields, weight, (all: BinanceOrder[]) => all.map(listed))],
    read: ([all]: [Array<OrderNews>]) => all,
  }
}

const ORDER = '/api/v3/order'
const cancelled = () => {}

/** The target of a pair, next to the stop that has our id as it is. */
const TARGET = '-t'
const PAIR = '-p'

function placePair(out: OrderOut, trigger: Trigger, other: Trigger) {
  const stop = trigger.kind === 'stop' ? trigger : other
  const target = trigger.kind === 'target' ? trigger : other
  const at = out.side === 'sell' ? 'below' : 'above'
  const limit = at === 'below' ? 'above' : 'below'
  return act(
    'POST',
    '/api/v3/orderList/oco',
    {
      symbol: out.market.id,
      side: out.side.toUpperCase(),
      quantity: out.size,
      listClientOrderId: `${out.id}${PAIR}`,
      [`${limit}Type`]: 'LIMIT_MAKER',
      [`${limit}Price`]: target.price,
      [`${limit}ClientOrderId`]: `${out.id}${TARGET}`,
      [`${at}Type`]: 'STOP_LOSS',
      [`${at}StopPrice`]: stop.price,
      [`${at}ClientOrderId`]: out.id,
      newOrderRespType: 'RESULT',
    },
    ({ orderReports }: { orderReports: Array<BinanceOrder> }) => {
      const waits = orderReports.find(({ type }) => type === 'STOP_LOSS')
      if (!waits) throw new Error('A pair without its stop')
      return placed(waits)
    },
  )
}

type BinanceMoney = { asset: string; free: string; locked: string }

export const binanceAccount: AccountFile<ApiKey, 'code'> = {
  keyFields: ['apiKey', 'secret'],
  broker,
  sign: signed,
  needsApp: () => 'its accounts',

  ownId,
  takesMoney: ({ type, hasTrigger }) => type === 'market' && !hasTrigger,
  takesPairs: true,

  place: (out) => {
    const { trigger, otherTrigger, type } = out
    if (trigger && otherTrigger) return placePair(out, trigger, otherTrigger)
    const isLimit = type === 'limit'
    const kind = trigger
      ? (trigger.kind === 'stop' ? 'STOP_LOSS' : 'TAKE_PROFIT') +
        (isLimit ? '_LIMIT' : '')
      : out.postOnly
        ? 'LIMIT_MAKER'
        : isLimit
          ? 'LIMIT'
          : 'MARKET'
    // Size and prices are canonical decimals. Escape both identifiers.
    const side = out.side === 'buy' ? 'BUY' : 'SELL'
    let to = `${ORDER}?${named(out.market.id)}&side=${side}&type=${kind}`
    if (isLimit && !out.postOnly) to += '&timeInForce=GTC'
    to += (out.isMoney ? '&quoteOrderQty=' : '&quantity=') + out.size
    if (isLimit && out.price !== null) to += '&price=' + out.price
    if (trigger) to += '&stopPrice=' + trigger.price
    to += `&newClientOrderId=${encodeURIComponent(out.id)}&newOrderRespType=RESULT`
    return act('POST', to, null, placed)
  },
  cancel: ({ id: symbol }, id) => [
    act(
      'DELETE',
      ORDER + '?' + named(symbol) + '&orderId=' + encodeURIComponent(id),
      null,
      cancelled,
    ),
  ],
  cancelOwn: ({ id: symbol }, origClientOrderId) =>
    act('DELETE', ORDER, { symbol, origClientOrderId }, () => {}),
  order: ({ id: symbol }, which) => [
    own(
      ORDER,
      'id' in which
        ? { symbol, orderId: which.id }
        : { symbol, origClientOrderId: which.ownId },
      4,
      listed,
    ),
  ],
  openOrders: () => orders('/api/v3/openOrders', {}, 80),
  pastOrdersOf: ({ id: symbol }) =>
    orders('/api/v3/allOrders', { symbol, limit: 100 }, 20),
  watch: () => [{ name: ACCOUNT, ask: null, socket: 'account' }],

  balances: () => ({
    asks: [
      own('/api/v3/account', { omitZeroBalances: true }, 20, (raw) => raw),
    ],
    read: ([{ balances }]: [{ balances: Array<BinanceMoney> }]) =>
      balances
        .filter(({ free, locked }) => above0(free) || above0(locked))
        .map(({ asset, free, locked }) => ({
          currency: asset,
          total: writeDecimal(plus(decimal(free), decimal(locked))),
          available: plain(free),
        })),
  }),
}
