// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Accounts and orders for coins at Upbit.
 *
 * What is not obvious about it:
 * - What happens to an account is only told to a program that puts its key in the
 *   header of the connection. No web page can do that, so the core asks.
 * - A market order buys for so much money and sells so many coins. One that buys
 *   so many coins goes as a limit order that takes what is there.
 * - One that buys for so much money mostly ends as cancelled: a crumb of the
 *   money is left over.
 * - No list says what an order filled at. Only the order itself does, with all of
 *   its trades.
 * - Fees are paid in what the pair is priced in.
 * - It takes no stop and no target from a program.
 * - It has nowhere to practise. It looks an order over when asked, which is what
 *   an order on paper is here.
 */

import {
  ZERO,
  decimal,
  divide,
  plain,
  plus,
  writeDecimal,
} from '../core/decimal'
import { base64url, jwtPart, digest512, hex, signSha512 } from '../core/hmac'
import { fitId } from '../core/own-id'
import { MAY_NOT, coinOf, isAbout, isAboutKey, momentOf } from './upbit-shared'
import type {
  AccountFile,
  ApiKey,
  Ask,
  Asks,
  OrderNews,
  OrderOut,
  OrderShape,
  Placed,
  Signature,
} from '../format'
import type { Key, OrderState } from '../types'

type UpbitTrade = { volume: string; funds: string; created_at: string }

type UpbitOrder = {
  uuid: string
  market: string
  side: 'bid' | 'ask'
  /** 'price' buys for so much money and 'market' sells so many coins. */
  ord_type: 'limit' | 'price' | 'market' | 'best'
  time_in_force?: string | null
  /** Of one for money it is how much of it. */
  price?: string | null
  volume?: string | null
  executed_volume: string
  paid_fee: string
  trades_count: number
  state: string
  identifier?: string | null
  created_at: string
  /** Only where one order was asked for. */
  trades?: Array<UpbitTrade>
}

type UpbitMoney = { currency: string; balance: string; locked: string }

// Signatures

const header = /* @__PURE__ */ jwtPart({ alg: 'HS512', typ: 'JWT' })

/** Another one each time. A page on a plain address has no `randomUUID`. */
function nonce(): string {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return hex(bytes).replace(
    /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
    '$1-$2-$3-$4-$5',
  )
}

/** The way an address would say it, also what is sent as JSON. */
function asQuery(text: string): string {
  const body = JSON.parse(text)
  let query = ''
  for (const name of Object.keys(body)) {
    if (query) query += '&'
    query += name + '=' + body[name]
  }
  return query
}

function sign({ to, headers, body }: Ask<unknown>, key: Key): Signature {
  const said = body ? asQuery(body) : decodeURIComponent(to.split('?')[1] ?? '')
  const token =
    header +
    '.' +
    jwtPart({
      access_key: key.apiKey,
      nonce: nonce(),
      ...(said
        ? { query_hash: hex(digest512(said)), query_hash_alg: 'SHA512' }
        : {}),
    })
  const seal = base64url(signSha512(key, token))
  return {
    to,
    body,
    headers: {
      ...headers,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${token}.${seal}`,
    },
  }
}

const own = <T>(to: string, read: (answer: any) => T): Ask<T> => ({
  to: `/v1${to}`,
  read,
  signed: true,
})

const send = <T>(
  to: string,
  about: Record<string, string | undefined>,
  read: (answer: any) => T,
): Ask<T> => ({
  to: `/v1${to}`,
  read,
  signed: true,
  method: 'POST',
  body: JSON.stringify(about),
  urgent: true,
})

// Reading

/** How many places the price of an order that filled in parts gets. */
const PLACES = 12

const STATES: Record<string, OrderState> = {
  done: 'filled',
  cancel: 'cancelled',
}

function order(raw: UpbitOrder): OrderNews {
  const { ord_type: kind, trades = [], price, volume } = raw
  // Our own market orders go as these too.
  const isMarket = kind !== 'limit' || raw.time_in_force === 'ioc'
  const buy = raw.side === 'bid'
  const isMoney = kind !== 'limit' && buy
  const count = decimal(raw.executed_volume)
  const filled = writeDecimal(count)
  const state = STATES[raw.state] ?? 'open'
  const createdAt = momentOf(raw.created_at)
  let updatedAt = createdAt
  let traded = ZERO
  for (const trade of trades) {
    updatedAt = Math.max(updatedAt, momentOf(trade.created_at))
    traded = plus(traded, decimal(trade.volume))
  }
  let averagePrice: string | undefined
  if (traded.digits > 0n) {
    let paid = ZERO
    for (const trade of trades) paid = plus(paid, decimal(trade.funds))
    averagePrice = writeDecimal(divide(paid, traded, PLACES))
  }
  return {
    id: raw.uuid,
    marketId: raw.market,
    ownId: raw.identifier ?? undefined,
    side: buy ? 'buy' : 'sell',
    type: isMarket ? 'market' : 'limit',
    price: isMarket || !price ? null : plain(price),
    filled,
    // A buy in money has no size in coins until it is over.
    size: isMoney
      ? state === 'open'
        ? undefined
        : filled
      : plain(volume ?? '0'),
    state: isMoney && state !== 'open' && count.digits > 0n ? 'filled' : state,
    averagePrice,
    quoteFee: plain(raw.paid_fee),
    createdAt,
    updatedAt,
  }
}

// Orders

const ORDER = '/order'

const one = (which: string): Ask<OrderNews | null> => ({
  to: `/v1${ORDER}?${which}`,
  read: order,
  signed: true,
  orElse: (said) => (isAbout(said, '404') ? { answer: null } : null),
})

/** So many of a list are asked for one by one, for what they filled at. */
const LOOKED_AT = 30

/** A list, and what each order in it that has traded filled at. */
const withTrades = (list: Ask<Array<UpbitOrder>>): Asks<Array<OrderNews>> => ({
  asks: [list],
  more: ([all]: [Array<UpbitOrder>]) =>
    all
      .filter((each) => each.trades_count > 0)
      .slice(0, LOOKED_AT)
      .map(({ uuid }) => one(`uuid=${uuid}`)),
  read: ([all, ...traded]: [Array<UpbitOrder>, ...Array<OrderNews | null>]) => {
    const found = new Map<string, OrderNews>()
    for (const each of traded) if (each) found.set(each.id, each)
    return all.map((each) => found.get(each.uuid) ?? order(each))
  },
})

const PAGE = 100
const openOrders = (page: number): string =>
  `/v1/orders/open?states[]=wait&states[]=watch&limit=${PAGE}&page=${page}`

/** It has no market order for this one, so a limit that fills at once does it. */
const isMadeUp = ({
  side,
  type,
  isMoney,
}: Pick<OrderShape, 'side' | 'type' | 'isMoney'>): boolean =>
  type === 'market' && side === 'buy' && !isMoney

function describe(
  out: OrderOut,
  identifier?: string,
): Record<string, string | undefined> {
  const ioc = isMadeUp(out)
  const limit = out.type === 'limit'
  return {
    market: out.market.id,
    side: out.side === 'buy' ? 'bid' : 'ask',
    volume: out.isMoney ? undefined : out.size,
    price: out.isMoney ? out.size : (out.price ?? undefined),
    ord_type: ioc || limit ? 'limit' : out.isMoney ? 'price' : 'market',
    time_in_force: ioc
      ? 'ioc'
      : limit && out.postOnly
        ? 'post_only'
        : undefined,
    identifier,
  }
}

const TRY = '/orders/test'
/** As far as anybody would want. */
const FAR = 0.05

const NO_ORDERS =
  'This key may not place orders. That is something to tick when a key is made at Upbit, next to the internet address it is for'

export const upbitAccount: AccountFile<ApiKey, never> = {
  keyFields: ['apiKey', 'secret'],
  sign,
  // Nothing says what a key may do. So it is handed an order to look over: any
  // other no is about the order.
  checkKey: () => ({
    ...send(
      TRY,
      {
        market: 'USDT-BTC',
        side: 'bid',
        volume: '0.001',
        price: '1000',
        ord_type: 'limit',
      },
      (): string | null => null,
    ),
    orElse: (said) => {
      if (isAbout(said, MAY_NOT)) return { answer: NO_ORDERS }
      return isAboutKey(said) ? null : { answer: null }
    },
  }),

  ownId: (id) => fitId(id, /^[\w-]{1,36}$/),
  noTriggers: true,
  worstPrice: { market: FAR, trigger: FAR, for: isMadeUp },
  takesMoney: ({ side, type }) => type === 'market' && side === 'buy',

  place: (out) =>
    send('/orders', describe(out, out.id), ({ uuid }: UpbitOrder): Placed => ({
      id: uuid,
    })),
  tryOut: (out) => send(TRY, describe(out), () => {}),
  cancel: (_, id) => [
    {
      to: `/v1${ORDER}?uuid=${id}`,
      read: () => {},
      signed: true,
      method: 'DELETE',
      urgent: true,
    },
  ],
  order: (_, which) => [
    one('id' in which ? `uuid=${which.id}` : `identifier=${which.ownId}`),
  ],
  openOrders: () =>
    withTrades({
      signed: true,
      read: (pages: Array<Array<UpbitOrder>>) => pages.flat(),
      to: openOrders(1),
      next: (all: Array<UpbitOrder>, from) =>
        all.length < PAGE
          ? null
          : openOrders(Number(from.split('page=')[1]) + 1),
    }),
  pastOrders: () =>
    withTrades(own(`/orders/closed?limit=${LOOKED_AT}`, (all) => all)),

  watch: () => [],
  asksEveryMs: 3_000,

  balances: () => ({
    asks: [own('/accounts', (all) => all)],
    read: ([all]: [Array<UpbitMoney>]) => {
      const amounts = []
      for (const { currency, balance, locked } of all) {
        const available = decimal(balance)
        const total = plus(available, decimal(locked))
        if (total.digits > 0n)
          amounts.push({
            currency: coinOf(currency),
            total: writeDecimal(total),
            available: writeDecimal(available),
          })
      }
      return amounts
    },
  }),
}
