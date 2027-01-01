// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Accounts and orders at Kraken, for coins. Orders go by request, because only
 * the connection for futures takes them so far.
 *
 * What is not obvious about it:
 * - It has no test network. An order can be sent to be looked over instead,
 *   and that is all a paper account does.
 * - A price is the trigger of an order that has one, and its limit then goes
 *   into a second field.
 * - Its answers name a pair in its oldest way, XBTUSD, and say what an order
 *   cost without a currency. That is the second one of the pair.
 * - Its balances have two old names: XXBT for bitcoin and ZUSD for dollars.
 *   What ends in .F earns something and can be spent like the rest.
 * - A stop that comes with an order ends in February 2027. What replaces it are
 *   groups of orders, which are not built here.
 */

import {
  type Decimal,
  decimal,
  minus,
  plus,
  writeDecimal,
  ZERO,
} from '../core/decimal'
import {
  COMMON,
  EXECUTIONS,
  accountSocket,
  isLimit,
  kindOf,
  mayDo,
  own,
  reasonOf,
} from './kraken-private'
import { coinOf, plain } from './kraken-shared'
import type {
  AccountFile,
  ApiKey,
  Ask,
  OrderNews,
  OrderOut,
  SocketRule,
} from '../format'
import type { Balance, OrderState, Side } from '../types'
import type { Fields } from './kraken-private'

export const krakenAccountSocket: SocketRule = accountSocket(
  'wss://ws-auth.kraken.com/v2',
  'spot',
)

type KrakenOrder = {
  cl_ord_id?: string
  status: string
  reason?: string | null
  /** Seconds. */
  opentm: number
  closetm?: number
  descr: {
    pair: string
    type: Side
    ordertype: string
    price: string
    price2: string
  }
  vol: string
  vol_exec: string
  fee: string
  /** What it filled at, on average. */
  price: string
  /** What a trailing one waits for now. */
  stopprice?: string
  reduce_only?: boolean
  oflags?: string
}
type KrakenOrders = Record<string, KrakenOrder>

const STATES: Record<string, OrderState> = {
  closed: 'filled',
  canceled: 'cancelled',
  expired: 'cancelled',
}

/** The first of these that is a price. Some are written as a distance. */
const priceIn = (text?: string): string | null =>
  text && /^\d+(\.\d+)?$/.test(text) && Number(text) > 0 ? plain(text) : null

function order(id: string, raw: KrakenOrder): OrderNews {
  const { descr, oflags = '' } = raw
  const kind = kindOf(descr.ordertype)
  const trigger = kind && (priceIn(raw.stopprice) ?? priceIn(descr.price))
  const limit = isLimit(descr.ordertype)
  const state = STATES[raw.status] ?? 'open'
  const createdAt = Math.floor(raw.opentm * 1_000)
  const filled = plain(raw.vol_exec)
  return {
    id,
    ownId: raw.cl_ord_id,
    marketId: descr.pair,
    side: descr.type,
    type: limit ? 'limit' : 'market',
    price: limit ? priceIn(kind ? descr.price2 : descr.price) : null,
    trigger: kind && trigger ? { kind, price: trigger } : null,
    // One in money has no size in coins until it has bought some.
    size: oflags.includes('viqc') ? filled : plain(raw.vol),
    filled,
    averagePrice: priceIn(raw.price),
    ...(Number(raw.fee) > 0 ? { quoteFee: plain(raw.fee) } : {}),
    reduceOnly: raw.reduce_only ?? false,
    state,
    why: state === 'cancelled' ? reasonOf(raw.reason) : null,
    createdAt,
    updatedAt: raw.closetm ? Math.floor(raw.closetm * 1_000) : createdAt,
  }
}

const orders = (all: KrakenOrders): Array<OrderNews> =>
  Object.keys(all).map((id) => order(id, all[id]))

/** Something that changes the account. */
const act = <T>(
  path: string,
  about: Fields,
  read: (result: any) => T,
): Ask<T> => {
  const request = own(path, about, read)
  request.urgent = true
  return request
}

const KINDS = { stop: 'stop-loss', target: 'take-profit' } as const

function describe(out: OrderOut): Fields {
  const { trigger, type } = out
  const limit = type === 'limit'
  const price = limit ? (out.price ?? undefined) : undefined
  // With viqc the size is in the second currency of the pair.
  const flags = out.postOnly
    ? out.isMoney
      ? 'post,viqc'
      : 'post'
    : out.isMoney
      ? 'viqc'
      : undefined
  return {
    ordertype: trigger
      ? `${KINDS[trigger.kind]}${limit ? '-limit' : ''}`
      : type,
    type: out.side,
    volume: out.size,
    pair: out.market.id,
    price: trigger ? trigger.price : price,
    price2: trigger ? price : undefined,
    trigger: trigger ? 'last' : undefined,
    oflags: flags,
    cl_ord_id: out.id,
  }
}

type KrakenMoney = {
  balance: string
  hold_trade: string
  credit?: string
  credit_used?: string
}

// Only known legacy names lose the X or Z prefix.
const OLD =
  /^(?:X(ETC|ETH|LTC|MLN|REP|XBT|XDG|XLM|XMR|XRP|ZEC)|Z(ARS|AUD|CAD|CLP|COP|DKK|EUR|GBP|GEL|GHS|JPY|LKR|MXN|PLN|SEK|UGX|USD|VND|XOF))$/
const OTHER_NAMES: Record<string, string> = { XBT: 'BTC', XDG: 'DOGE' }

/** The name everybody knows, with what tells it apart from the rest of it. */
function currencyOf(name: string): string {
  const dot = name.indexOf('.')
  const first = dot < 0 ? name : name.slice(0, dot)
  const known = OLD.test(first) ? first.slice(1) : first
  let currency = coinOf(OTHER_NAMES[known] ?? known)
  // It earns something, and is spent under the name without it.
  if (dot >= 0) {
    for (const suffix of name.slice(dot + 1).split('.')) {
      if (suffix !== 'F') currency += '.' + suffix
    }
  }
  return currency
}

function balances(all: Record<string, KrakenMoney>): Array<Balance> {
  const found = new Map<string, { total: Decimal; available: Decimal }>()
  for (const name of Object.keys(all)) {
    const raw = all[name]
    const currency = currencyOf(name)
    const total = decimal(raw.balance)
    const left = minus(
      plus(total, decimal(raw.credit ?? '0')),
      plus(decimal(raw.credit_used ?? '0'), decimal(raw.hold_trade)),
    )
    const available = left.digits > 0n ? left : ZERO
    const there = found.get(currency)
    if (there) {
      there.total = plus(there.total, total)
      there.available = plus(there.available, available)
    } else found.set(currency, { total, available })
  }
  const result = []
  for (const [currency, balance] of found) {
    const total = writeDecimal(balance.total)
    if (Number(total) !== 0)
      result.push({
        currency,
        total,
        available: writeDecimal(balance.available),
      })
  }
  return result
}

const first = (all: KrakenOrders) => orders(all)[0] ?? null

const single = <T>(ask: Ask<T>) => ({
  asks: [ask],
  read: (answers: [T]) => answers[0],
})

export const krakenAccount: AccountFile<ApiKey, never> = {
  ...COMMON,
  checkKey: mayDo(['query-funds', 'query-open-trades']),
  marketNames: ({ own: names }) => (names ? [String(names.altname)] : []),
  takesMoney: ({ type, side, hasTrigger }) =>
    type === 'market' && side === 'buy' && !hasTrigger,

  place: (out) =>
    act('AddOrder', describe(out), ({ txid }: { txid: Array<string> }) => {
      if (!txid[0]) throw new Error('An order without a number')
      return { id: txid[0] }
    }),
  tryOut: (out) =>
    act('AddOrder', { ...describe(out), validate: 'true' }, () => {}),
  cancel: (_, id) => [act('CancelOrder', { txid: id }, () => {})],
  order: (_, which) => {
    if ('id' in which) return [own('QueryOrders', { txid: which.id }, first)]
    const about = { cl_ord_id: which.ownId }
    return [
      own('OpenOrders', about, ({ open }: { open: KrakenOrders }) =>
        first(open),
      ),
      own('ClosedOrders', about, ({ closed }: { closed: KrakenOrders }) =>
        first(closed),
      ),
    ]
  },
  openOrders: () =>
    single(
      own('OpenOrders', {}, ({ open }: { open: KrakenOrders }) => orders(open)),
    ),
  pastOrders: () =>
    single(
      own('ClosedOrders', {}, ({ closed }: { closed: KrakenOrders }) =>
        orders(closed),
      ),
    ),
  watch: () => [
    {
      name: EXECUTIONS,
      ask: { channel: EXECUTIONS, snap_orders: true, snap_trades: false },
      socket: 'account',
    },
  ],

  balances: () => single(own('BalanceEx', {}, balances)),
}
