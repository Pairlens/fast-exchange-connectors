// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Accounts and orders on OKX.
 *
 * What is not obvious about it:
 * - A key is known at one of its three companies, and the others say that it
 *   does not exist. `region` is where the account was opened: a country, or
 *   `EEA`, `US` or `GLOBAL`.
 * - Only the global one lets a web page read what it answers to a key.
 * - Orders with a trigger are on a list of their own, with numbers of their own.
 *   When the price comes OKX places an ordinary order with a new number, and
 *   that one says which it came from.
 * - Sizes of a future are contracts. Those of a market order in spot are what
 *   `tgtCcy` says: without it a buy is in money and a sale in coins.
 * - A stop that goes along with an order is not taken with a market order whose
 *   size is in what somebody receives.
 * - A fee somebody paid is less than zero.
 * - The answer to a cancel says that the wish was heard. The order says whether
 *   it came true.
 */

import { ZERO, decimal, divide, minus, writeDecimal } from '../core/decimal'
import { isoTime } from '../core/time'
import { isEuropean } from '../core/europe'
import { signBase64 } from '../core/hmac'
import { cancelById } from '../core/cancel'
import { signedHeaders } from '../core/headers'
import { simpleJson } from '../core/json'
import { fitId } from '../core/own-id'
import type {
  AccountFile,
  ApiKey,
  Ask,
  News,
  OrderNews,
  PositionNews,
  Refusal,
  TriggerKind,
  Where,
} from '../format'
import type { Balance, Key, MarketKind, OrderState } from '../types'

type OkxOrder = {
  instId: string
  ordId: string
  clOrdId: string
  /** What it waited as, when a trigger brought it here. */
  algoId?: string
  algoClOrdId?: string
  source?: string
  side: 'buy' | 'sell'
  ordType: string
  px: string
  sz: string
  tgtCcy: string
  accFillSz: string
  avgPx: string
  fee: string
  feeCcy: string
  reduceOnly: string
  state: string
  cancelSource?: string
  cancelSourceReason?: string
  cTime: string
  uTime: string
}
type OkxWaiting = {
  instId: string
  algoId: string
  algoClOrdId: string
  /** What it became, once its price came. */
  ordId: string
  ordIdList?: Array<string>
  side: 'buy' | 'sell'
  sz: string
  tgtCcy: string
  slTriggerPx: string
  slOrdPx: string
  tpTriggerPx: string
  tpOrdPx: string
  /** Which of the two it was. */
  actualSide: string
  reduceOnly: string
  closeFraction: string
  state: string
  failCode: string
  cTime: string
  uTime: string
}
type OkxPosition = {
  instId: string
  instType: string
  pos: string
  posSide: 'net' | 'long' | 'short'
  mgnMode: 'cross' | 'isolated'
  avgPx: string
  markPx: string
  liqPx: string
  lever: string
  upl: string
  notionalUsd: string
  imr: string
  margin: string
  mmr: string
}
type OkxMoney = {
  ccy: string
  eq: string
  availBal: string
  availEq: string
}

/** Which of the three companies somebody is a customer of. */
export type OkxCompany = 'eea' | 'us' | 'global'

const AMERICA = new Set(['US', 'AU'])

export function companyOf({ region }: Where): OkxCompany {
  if (!region) return 'global'
  if (isEuropean(region)) return 'eea'
  return AMERICA.has(region.toUpperCase()) ? 'us' : 'global'
}

const HOME: Record<OkxCompany, string> = {
  eea: 'https://eea.okx.com',
  us: 'https://us.okx.com',
  global: 'https://www.okx.com',
}

/** Only the global one lets a web page read what it answers to a key. */
const CLOSED: Record<OkxCompany, string | null> = {
  eea: 'its European accounts',
  us: 'its accounts in the US and Australia',
  global: null,
}

/** An empty text is how it says that there is nothing. */
export const number = (text: string | undefined): number | null =>
  text === undefined || text === '' ? null : Number(text)

const plain = (text: string): string =>
  text ? writeDecimal(decimal(text)) : '0'

const ask = <T>(
  path: string,
  weight: number,
  read: (data: Array<any>) => T,
): Ask<T> => ({
  to: `/api/v5${path}`,
  weight,
  signed: true,
  read: ({ data }) => read(data),
})

/** Something that changes the account. */
const act = <T>(
  to: string,
  body: object | string,
  read: (data: Array<any>) => T,
): Ask<T> => ({
  to,
  weight: 1,
  signed: true,
  read: ({ data }) => read(data),
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
  urgent: true,
})

const sign: AccountFile['sign'] = (
  { to, method, headers, body },
  key,
  at,
  where,
) => {
  const moment = isoTime(at)
  const signed = `${moment}${method ?? 'GET'}${to}${body ?? ''}`
  const signature = signBase64(key, signed)
  const auth: Record<string, string> = {
    'OK-ACCESS-KEY': key.apiKey,
    'OK-ACCESS-SIGN': signature,
    'OK-ACCESS-TIMESTAMP': moment,
    'OK-ACCESS-PASSPHRASE': key.passphrase,
  }
  return {
    to: HOME[companyOf(where)] + to,
    body,
    headers: signedHeaders(headers, auth),
  }
}

/** The first word on a connection that belongs to somebody. */
export function signIn(key: Key, at: number): string {
  const timestamp = String(Math.floor(at / 1000))
  const signed = `${timestamp}GET/users/self/verify`
  return JSON.stringify({
    op: 'login',
    args: [
      {
        apiKey: key.apiKey,
        passphrase: key.passphrase,
        timestamp,
        sign: signBase64(key, signed),
      },
    ],
  })
}

// Orders

// Live and partially filled orders both stay open.
const STATES: Partial<Record<string, OrderState>> = {
  filled: 'filled',
  canceled: 'cancelled',
  mmp_canceled: 'cancelled',
}

/** Somebody cancelled it, which needs no explaining. */
const BY_USER = '1'

/** An amount of money as coins at this price, for a size that was one. */
const forMoney = (money: string, price: string): string =>
  Number(price) > 0
    ? writeDecimal(divide(decimal(money), decimal(price), 8))
    : '0'

function order(raw: OkxOrder): OrderNews {
  const { algoId, source = '', ordType, avgPx } = raw
  const state = STATES[raw.state] ?? 'open'
  // A trigger, a stop or target, or a trailing order can give rise to this one.
  const from =
    algoId && (source === '6' || source === '7' || source === '25')
      ? algoId
      : null
  const isMarket = ordType === 'market' || ordType === 'optimal_limit_ioc'
  const filled = plain(raw.accFillSz)
  return {
    id: from ?? raw.ordId,
    ownId: (from ? raw.algoClOrdId : raw.clOrdId) || undefined,
    ...(from ? { nowId: raw.ordId } : { trigger: null }),
    marketId: raw.instId,
    side: raw.side,
    type: isMarket ? 'market' : 'limit',
    price: raw.px && !isMarket ? plain(raw.px) : null,
    size:
      raw.tgtCcy !== 'quote_ccy'
        ? plain(raw.sz)
        : state === 'open'
          ? forMoney(raw.sz, avgPx)
          : filled,
    filled,
    averagePrice: avgPx ? plain(avgPx) : null,
    // OKX reports a charge as a negative amount and a rebate as positive.
    fee:
      Number(raw.fee) !== 0
        ? {
            amount: writeDecimal(minus(ZERO, decimal(raw.fee))),
            currency: raw.feeCcy,
          }
        : null,
    reduceOnly: raw.reduceOnly === 'true',
    wholePosition: false,
    state,
    why:
      raw.cancelSource && raw.cancelSource !== BY_USER
        ? raw.cancelSourceReason || null
        : null,
    createdAt: Number(raw.cTime),
    updatedAt: Number(raw.uTime),
  }
}

function waitingState(raw: OkxWaiting): Partial<OrderNews> {
  switch (raw.state) {
    case 'canceled':
      return { state: 'cancelled' }
    case 'order_failed':
      return {
        state: 'refused',
        why: `Its price came and OKX could not place it (${raw.failCode})`,
      }
    case 'effective': {
      const nowId = raw.ordIdList?.[0] || raw.ordId
      return nowId ? { nowId } : { state: 'filled' }
    }
    default:
      return { state: 'open' }
  }
}

/** An order that waits for its price, or for the first of two. */
function waiting(raw: OkxWaiting): OrderNews {
  const stop = raw.slTriggerPx
    ? { kind: 'stop' as const, price: plain(raw.slTriggerPx) }
    : null
  const target = raw.tpTriggerPx
    ? { kind: 'target' as const, price: plain(raw.tpTriggerPx) }
    : null
  // Once one of them went off, that is what the order was.
  const stopFirst = stop && (!target || raw.actualSide !== 'tp')
  const trigger = stopFirst ? stop : target
  const at = stopFirst ? raw.slOrdPx : raw.tpOrdPx
  const isMarket = !trigger || !(Number(at) > 0)
  return {
    id: raw.algoId,
    ownId: raw.algoClOrdId || undefined,
    marketId: raw.instId,
    side: raw.side,
    type: isMarket ? 'market' : 'limit',
    price: isMarket ? null : plain(at),
    trigger,
    otherTrigger: stopFirst ? target : stop,
    size:
      raw.tgtCcy === 'quote_ccy'
        ? forMoney(raw.sz, trigger?.price ?? '')
        : plain(raw.sz),
    reduceOnly: raw.reduceOnly === 'true',
    wholePosition: Number(raw.closeFraction) > 0,
    createdAt: Number(raw.cTime),
    updatedAt: Number(raw.uTime || raw.cTime),
    ...waitingState(raw),
  }
}

/** What it calls the lists of orders an account hears about. */
const ORDERS = 'orders'
const STOPS_TOPIC = 'orders-algo'
const orderTopic = (name: string, socket: string) => ({
  name,
  ask: { channel: name, instType: 'ANY' },
  socket,
})

/** What is told about an account. Nothing when it is about something else. */
export function accountNews(channel: string, data: Array<any>): Array<News> {
  if (channel === ORDERS) return [{ on: channel, orders: orders(data) }]
  if (channel === STOPS_TOPIC) {
    return [{ on: channel, orders: stops(data.filter(isStopOrTarget)) }]
  }
  return []
}

export const isAccountTopic = (channel: string): boolean =>
  channel === ORDERS || channel === STOPS_TOPIC

/** Its other kinds wait for something else than a stop or a target price. */
const isStopOrTarget = ({ slTriggerPx, tpTriggerPx }: OkxWaiting): boolean =>
  Boolean(slTriggerPx || tpTriggerPx)

// What went wrong

const ABOUT_KEY = new Set(
  (
    '50035 50100 50101 50103 50104 50105 50106 50107 50108 50109 50110 50111 ' +
    '50112 50113 50114 50119 50120 50121'
  ).split(' '),
)
const NOT_THERE = new Set('51400 51401 51402 51416 51503 51603'.split(' '))
/** Too busy, down, or it gave up waiting for itself. It may have done it. */
const IN_TROUBLE = new Set('50001 50004 50013 50026'.split(' '))
const TOO_OFTEN = new Set('50011 50040 50061'.split(' '))
/** What a sign-in is told when it is not taken. */
const NOT_LET_IN = new Set(
  '60004 60005 60006 60007 60009 60024 60032'.split(' '),
)

export const isNotLetIn = (code: string | undefined): boolean =>
  code !== undefined && NOT_LET_IN.has(code)

export function refusal(_: number, answer: any): Refusal | null {
  if (typeof answer?.code !== 'string') return null
  const first = Array.isArray(answer.data) ? answer.data[0] : undefined
  // An answer about a list says 1 or 2 and has the reason next to the order.
  const code: string = first?.sCode || answer.code
  if (code === '0') return null
  let said: string | undefined = first?.sMsg || answer.msg || undefined
  if (code === '51001') return { kind: 'unlisted', said }
  // One number for two things.
  if (
    NOT_THERE.has(code) ||
    (code === '51412' && /triggered/i.test(said ?? ''))
  ) {
    return { kind: 'gone', said }
  }
  if (TOO_OFTEN.has(code)) return { kind: 'busy', said }
  if (IN_TROUBLE.has(code)) return { kind: 'network', said }
  if (ABOUT_KEY.has(code)) return { kind: 'key', said: `${said} (${code})` }
  if (code === '50102') {
    said = `${said} The clock of this device is off`
  }
  // A key has a list of coins and one of markets, and starts with neither full.
  else if (code === '50123') {
    said =
      'This API key may not trade this coin. On OKX, edit the key and add the coin to its list'
  } else if (code === '50124') {
    said =
      'This API key may not trade this kind of market. On OKX, edit the key and tick it under Markets. X-Perps, the futures of European accounts, are under "Expiry" there. A demo key may not offer them'
  }
  // An account in its spot mode takes no futures.
  else if (code === '51010') {
    const words = said?.replace(/\.$/, '')
    said = `${words}. The mode is a setting on OKX itself, and futures need "Futures mode"`
  }
  // It wants to hear whether an order is for the long or for the short one.
  else if (code === '51000' && said?.includes('posSide')) {
    said =
      'This account holds a long and a short of the same contract apart. The position mode is a setting on OKX itself, and orders from here need "One-way mode"'
  }
  return { kind: 'refused', said }
}

// The rest

const position = (raw: OkxPosition): PositionNews => {
  const signed = Number(raw.pos)
  const isolated = raw.mgnMode === 'isolated'
  return {
    marketId: raw.instId,
    side: raw.posSide === 'net' ? (signed < 0 ? 'short' : 'long') : raw.posSide,
    size: raw.pos,
    entry: number(raw.avgPx),
    mark: number(raw.markPx),
    liquidation: number(raw.liqPx),
    leverage: number(raw.lever),
    isolated,
    profit: number(raw.upl),
    worth: number(raw.notionalUsd),
    margin: number(isolated ? raw.margin : raw.imr),
    maintenance: number(raw.mmr),
  }
}

function balances([details, dollar]: [
  Array<OkxMoney>,
  string?,
]): Array<Balance> {
  const found: Array<Balance> = []
  for (const { ccy, eq, availEq, availBal } of details) {
    if (!(Number(eq) > 0)) continue
    const balance: Balance = {
      currency: ccy,
      total: plain(eq),
      // What its profits allow for on top, where it has futures.
      available: plain(availEq || availBal),
    }
    if (ccy === dollar && dollar !== 'USD') balance.settles = 'USD'
    found.push(balance)
  }
  return found
}

/** OKX lists dollar contracts as futures. */
export const PERPS = ['SWAP', 'FUTURES']

const TYPES: Partial<Record<MarketKind, Array<string>>> = {
  // Orders in spot on borrowed money are in the same markets.
  spot: ['SPOT', 'MARGIN'],
  perp: PERPS,
}

type TriggerPrices = Partial<
  Pick<OkxWaiting, 'slTriggerPx' | 'slOrdPx' | 'tpTriggerPx' | 'tpOrdPx'>
>

/** An attached exit always takes the market price when triggered. */
function waitFor(
  fields: TriggerPrices,
  kind: TriggerKind,
  at: string,
  then: string | null = null,
) {
  if (kind === 'stop') {
    fields.slTriggerPx = at
    fields.slOrdPx = then ?? AT_MARKET
  } else {
    fields.tpTriggerPx = at
    fields.tpOrdPx = then ?? AT_MARKET
  }
}

const done = () => {}
const cancelFirst = (instId: string, id: string) =>
  act(
    '/api/v5/trade/cancel-order',
    simpleJson(instId) && simpleJson(id)
      ? `{"instId":"${instId}","ordId":"${id}"}`
      : { instId, ordId: id },
    done,
  )
const placed = ([{ ordId }]: Array<any>) => ({ id: ordId })
const orders = (data: Array<OkxOrder>) => data.map(order)
const stops = (data: Array<OkxWaiting>) => data.map(waiting)
const together = (lists: Array<Array<OrderNews>>) => lists.flat()

const STOPS = 'ordType=conditional,oco'

export const okxAccount: AccountFile<ApiKey | 'passphrase', 'code'> = {
  keyFields: ['apiKey', 'secret', 'passphrase'],
  // Also for whoever has a code of its AI Builder programme.
  broker: {
    fields: ['code'],
    trouble: ({ code }) =>
      /^[0-9a-z]{1,16}$/i.test(code)
        ? null
        : 'An OKX broker code is up to 16 letters and digits',
  },
  sign,
  needsApp: (where) => CLOSED[companyOf(where)],

  // Letters and digits, 32 at most.
  ownId: (id) => fitId(id, /^[0-9a-z]{1,32}$/i),
  // One that waits is only taken in money when it buys.
  takesMoney: ({ market, side, type, hasTrigger }) =>
    market.kind === 'spot' &&
    type === 'market' &&
    (!hasTrigger || side === 'buy'),
  takesPairs: true,
  // A market order whose size is in what somebody receives brings none.
  takesExits: ({ market, side, type, isMoney }) =>
    market.kind === 'perp' || type === 'limit' || isMoney === (side === 'buy'),

  place: (out, _, { broker }) => {
    const { id, market, side, size, isMoney, price, exits } = out
    const { trigger, otherTrigger } = out
    const instId = market.id
    const isSpot = market.kind === 'spot'
    const isMarket = out.type === 'market'
    if (
      isSpot &&
      !broker &&
      !trigger &&
      !exits.length &&
      !out.reduceOnly &&
      simpleJson(instId) &&
      simpleJson(id) &&
      simpleJson(size) &&
      (isMarket || simpleJson(price)) &&
      (side === 'buy' || side === 'sell')
    ) {
      const start = `{"instId":"${instId}","tdMode":"cash","side":"${side}","sz":"${size}",`
      const body = isMarket
        ? `${start}"tgtCcy":"${isMoney ? 'quote_ccy' : 'base_ccy'}","ordType":"market","clOrdId":"${id}"}`
        : `${start}"ordType":"${out.postOnly ? 'post_only' : 'limit'}","clOrdId":"${id}","px":"${price}"}`
      return act('/api/v5/trade/order', body, placed)
    }
    const fields: TriggerPrices & Record<string, unknown> = {
      instId,
      tdMode: isSpot ? 'cash' : 'cross',
      side,
      sz: size,
    }
    // A buy and a sale start out differently. A sale that waits always counts coins.
    if (isSpot && isMarket && !(trigger && side === 'sell'))
      fields.tgtCcy = isMoney ? 'quote_ccy' : 'base_ccy'
    if (out.reduceOnly) fields.reduceOnly = true
    if (broker) fields.tag = broker.code
    if (trigger) {
      fields.ordType = otherTrigger ? 'oco' : 'conditional'
      fields.algoClOrdId = id
      waitFor(fields, trigger.kind, trigger.price, price)
      if (otherTrigger) waitFor(fields, otherTrigger.kind, otherTrigger.price)
      return act('/api/v5/trade/order-algo', fields, ([{ algoId }]) => ({
        id: algoId,
      }))
    }
    fields.ordType = isMarket ? 'market' : out.postOnly ? 'post_only' : 'limit'
    fields.clOrdId = id
    if (!isMarket) fields.px = price
    if (exits.length) {
      const attached: TriggerPrices = {}
      for (const exit of exits) waitFor(attached, exit.kind, exit.trigger)
      fields.attachAlgoOrds = [attached]
    }
    return act('/api/v5/trade/order', fields, placed)
  },
  cancel: /* @__PURE__ */ cancelById([
    cancelFirst,
    (instId, id) =>
      act('/api/v5/trade/cancel-algos', [{ instId, algoId: id }], done),
  ]),
  order: ({ id: instId }, which) => {
    const [plainly, waitingFor] =
      'id' in which
        ? [`ordId=${which.id}`, `algoId=${which.id}`]
        : [`clOrdId=${which.ownId}`, `algoClOrdId=${which.ownId}`]
    return [
      ask(`/trade/order?instId=${instId}&${plainly}`, 1, ([raw]) =>
        raw ? order(raw) : null,
      ),
      ask(`/trade/order-algo?${waitingFor}`, 2, ([raw]) =>
        raw ? waiting(raw) : null,
      ),
    ]
  },
  openOrders: () => ({
    asks: [
      ask('/trade/orders-pending', 1, orders),
      ask(`/trade/orders-algo-pending?${STOPS}`, 2, stops),
    ],
    read: together,
  }),
  // The last seven days. One that waited and went off is told by what it became.
  pastOrders: (_, kinds) => ({
    asks: [
      ...kinds
        .flatMap((kind) => TYPES[kind] ?? [])
        .map((type) =>
          ask(`/trade/orders-history?instType=${type}`, 1, orders),
        ),
      ...['canceled', 'order_failed'].map((state) =>
        ask(`/trade/orders-algo-history?${STOPS}&state=${state}`, 2, stops),
      ),
    ],
    read: together,
  }),
  watch: () => [
    orderTopic(ORDERS, 'private'),
    orderTopic(STOPS_TOPIC, 'business'),
  ],

  balances: (_, kinds) => ({
    asks: [
      ask('/account/balance', 4, ([account]) => account?.details ?? []),
      ...(kinds.includes('perp')
        ? [ask('/account/config', 8, ([account]) => account?.settleCcy)]
        : []),
    ],
    read: balances,
  }),
  positions: () =>
    ask('/account/positions', 4, (data: Array<OkxPosition>) => {
      const all = []
      for (const row of data)
        if (PERPS.includes(row.instType) && Number(row.pos) !== 0)
          all.push(position(row))
      return all
    }),
  // Whether a position has money of its own is said by each order there.
  onlyCross: true,
  leverage: ({ id }) =>
    ask(
      `/account/leverage-info?instId=${id}&mgnMode=cross`,
      2,
      ([{ lever }]) => ({ times: Number(lever), isolated: false }),
    ),
  setLeverage: ({ id }, { times }) => [
    act(
      '/api/v5/account/set-leverage',
      { instId: id, lever: String(times), mgnMode: 'cross' },
      done,
    ),
  ],
}

/** Where a price would be, for an order that takes any. */
const AT_MARKET = '-1'
