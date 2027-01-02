// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * What everything at Bitget has in common: how a request is written and signed,
 * how a no is spelled, and how its connections talk.
 *
 * It has two generations next to each other, `v2` and `v3`, and neither can do
 * it all. Prices come from both. An account belongs to one of them: a classic
 * account answers to `v2` only and a unified one to `v3` only.
 */

import { above0 } from '../core/rows'
import { query } from '../core/query'
import { oneCode } from '../core/broker'
import { plain } from '../core/decimal'
import { base64, signSha256 } from '../core/hmac'
import { fitId } from '../core/own-id'
import type {
  AccountFile,
  Ask,
  News,
  OrderNews,
  OrderShape,
  OrderOut,
  Refusal,
  Signature,
  SocketRule,
  Where,
} from '../format'
import type { Key, Market, OrderState, Side } from '../types'

export { above0, plain }

// What only its markets have to say

export type Own = {
  /** How far above the last price somebody may offer to buy, as a fraction. */
  band: number
  /** A share of a company as a coin, which has less of everything. */
  isShare?: true
}
/** Null of a market that was guessed: the list is not here yet. */
export const ownOf = ({ own }: Market): Own | null =>
  (own as unknown as Own | undefined) ?? null

// Requests

export type Fields = Record<string, string | number | undefined>

export const get = <T>(
  path: string,
  about: Fields,
  read: (data: any) => T,
): Ask<T> => ({
  to: query(path, about),
  read: ({ data }) => read(data),
})

export const signed = <T>(
  path: string,
  about: Fields,
  read: (data: any) => T,
): Ask<T> => ({ ...get(path, about, read), signed: true })

/** All of a list that comes a hundred at a time. */
export function pages<TRaw>(
  path: string,
  about: Fields,
  rowsOf: (data: any) => Array<TRaw>,
  /** What the next question has to say, out of the last answer. */
  after: (last: TRaw, data: any) => Fields,
): Ask<Array<TRaw>> {
  const wanted = { ...about, limit: PAGE }
  return {
    to: query(path, wanted),
    signed: true,
    read: (answers) => answers.flatMap(({ data }: any) => rowsOf(data)),
    next: ({ data }) => {
      const rows = rowsOf(data)
      const last = rows.at(-1)
      if (rows.length < PAGE || !last) return null
      return query(path, { ...wanted, ...after(last, data) })
    },
  }
}
export const PAGE = 100

/** Something that changes the account. */
export const act = <T>(
  path: string,
  about: Fields,
  read: (data: any) => T,
): Ask<T> => ({
  to: path,
  read: ({ data }) => read(data),
  signed: true,
  method: 'POST',
  urgent: true,
  body: JSON.stringify(about),
})

// Orders

/** A purchase of so many coins at market, which it has no order for. */
const isMadeUp = ({
  type,
  side,
  isMoney,
}: Pick<OrderShape, 'type' | 'side' | 'isMoney'>): boolean =>
  type === 'market' && side === 'buy' && !isMoney

type OrderName = { id: string } | { ownId: string }

export const which =
  (by: OrderName) =>
  ({ orderId, clientOid }: { orderId: string; clientOid: string }) =>
    'id' in by ? orderId === by.id : clientOid === by.ownId

export const numberOf = (by: OrderName): Fields =>
  'id' in by ? { orderId: by.id } : { clientOid: by.ownId }

export const cancel = (to: string, fields: Fields) => act(to, fields, () => {})
export const placed = ({ orderId }: { orderId: string }) => ({ id: orderId })

/** Add the price and instructions to the fresh fields of this request. */
export function placeOrder(
  path: string,
  about: Fields,
  out: OrderOut,
  unified = false,
) {
  const atOnce = isMadeUp(out)
  const isLimit = out.type === 'limit' || atOnce
  const force = atOnce ? 'ioc' : out.postOnly ? 'post_only' : 'gtc'
  about.orderType = isLimit ? 'limit' : 'market'
  if (!unified) about.force = force
  if (isLimit && out.price !== null) {
    about.price = out.price
    if (unified) about.timeInForce = force
  }
  return act(path, about, placed)
}

/** Farther than this from the last price no order of ours goes. */
const FAR = 0.05
/** Some of it is left, as the last price is not where the book is. */
const IN_ITS_BAND = 0.8

/** What both kinds of account have in common. */
export const common = {
  keyFields: ['apiKey', 'secret', 'passphrase'] as const,
  // Its prices may be read by any page.
  needsApp: () => 'its accounts',
  broker: oneCode,
  sign,
  // 32 of these are what both of its generations take.
  ownId: (id) => fitId(id, /^[\w-]{1,32}$/),
  worstPrice: {
    market: (market) =>
      Math.min(FAR, (ownOf(market)?.band ?? FAR) * IN_ITS_BAND),
    trigger: FAR,
    for: (order) => !order.hasTrigger && isMadeUp(order),
  },
  takesMoney: ({ type, side, hasTrigger }) =>
    type === 'market' && side === 'buy' && !hasTrigger,
  linksLater: true,
} satisfies Partial<AccountFile>

export const STATES: Record<string, OrderState | undefined> = {
  filled: 'filled',
  cancelled: 'cancelled',
}

export function sideOf(side: string): Side {
  return side === 'sell' ? 'sell' : 'buy'
}

/** How an order of either kind of account is told, once it was read. */
export function order(
  common: {
    orderId: string
    clientOid: string
    orderType: string
    side: string
  },
  raw: {
    marketId: string
    /** What its answers call `force` or `timeInForce`. */
    lasts?: string
    price?: string
    size: string
    filled: string
    averagePrice?: string
    fee: OrderNews['fee']
    status: string
    why?: string
    createdAt: string
    updatedAt: string
  },
): OrderNews {
  const side = sideOf(common.side)
  const isAtMarket = common.orderType === 'market' || raw.lasts === 'ioc'
  const isMoney = common.orderType === 'market' && side === 'buy'
  const filled = plain(raw.filled || '0')
  const hasTraded = above0(filled) !== null
  const state = STATES[raw.status] ?? 'open'
  return {
    id: common.orderId,
    ownId: common.clientOid || undefined,
    marketId: raw.marketId,
    side,
    type: isAtMarket ? 'market' : 'limit',
    price: isAtMarket ? null : plain(raw.price || '0'),
    // One in money has no size in coins until it has bought some.
    size: isMoney ? filled : plain(raw.size),
    filled,
    averagePrice: above0(raw.averagePrice)
      ? plain(raw.averagePrice as string)
      : null,
    fee: hasTraded ? raw.fee : null,
    // A crumb of the money is always left.
    state: state === 'cancelled' && isMoney && hasTraded ? 'filled' : state,
    why: raw.why || null,
    createdAt: Number(raw.createdAt),
    updatedAt: Number(raw.updatedAt),
  }
}

export type BitgetFee = { feeCoin: string; fee: string | null }

/** Some of it may have been paid in BGB. What there is most of is what is told. */
export function feeOf(all: Array<BitgetFee> | undefined): OrderNews['fee'] {
  const paid = all?.find(({ fee }) => Number(fee) !== 0)
  if (!paid?.fee) return null
  return {
    amount: plain(paid.fee.replace(/^-/, '')),
    currency: paid.feeCoin.toUpperCase(),
  }
}

// Refusals

/** Its numbers, by what they mean to whoever asked. */
const KIND_OF = new Map<string, Refusal['kind']>()
for (const [kind, codes] of [
  // 40099 is what a demo key and a real one get where the other belongs.
  // People report this code even though the manual leaves it out.
  [
    'key',
    '22010 25620 40001 40002 40003 40005 40006 40008 40009 40011 40012 40014 40018 40025 40036 40037 40038 40040 40041 40099',
  ],
  ['unlisted', '25100 40034 40102'],
  ['gone', '25204 25597 40109 43001 43004 43020 43021 43025 43026'],
  ['busy', '429 25004 40500'],
  // Its manual says to look for an order after one of these.
  ['network', '25000 25001 40010 40015 40200 40725 40808 45001'],
] as const)
  for (const code of codes.split(' ')) KIND_OF.set(code, kind)

export function refusal(status: number, answer: any): Refusal | null {
  const code = answer?.code === undefined ? undefined : String(answer.code)
  if (code === undefined) return null
  if (code === '00000') {
    // It took the question for a stop to be cancelled, and did not do it.
    return answer.data?.result === 'failure'
      ? { kind: 'gone', said: 'It could not be cancelled any more' }
      : null
  }
  const said: string = answer.msg || 'No reason given'
  const kind = KIND_OF.get(code) ?? (status >= 500 ? 'network' : 'refused')
  return { kind, said: kind === 'key' ? `${said} (${code})` : said }
}

// Signatures

const seal = (key: Key, words: string): string => base64(signSha256(key, words))

function sign(
  { to, method = 'GET', body = '' }: Ask<unknown>,
  key: Key,
  at: number,
  { broker }: Where,
): Signature {
  return {
    to,
    body: body || undefined,
    headers: {
      'ACCESS-KEY': key.apiKey,
      'ACCESS-SIGN': seal(key, `${at}${method}${to}${body}`),
      'ACCESS-TIMESTAMP': String(at),
      'ACCESS-PASSPHRASE': key.passphrase,
      'Content-Type': 'application/json',
      // What it says no with is Chinese without this.
      locale: 'en-US',
      ...(broker ? { 'X-CHANNEL-API-CODE': broker.code } : {}),
    },
  }
}

// Connections

/** What to listen to, the way each generation writes it. */
export type Arg = {
  instType: string
  // The older one.
  channel?: string
  instId?: string
  // The newer one.
  topic?: string
  symbol?: string
  interval?: string
}

export type BitgetFrame = {
  event?: string
  code?: number | string
  msg?: string
  action?: string
  arg?: Arg
  data?: Array<any>
  ts?: number
}

export function nameOf(arg: Arg): string {
  let name = ''
  for (const part of [
    arg.topic ?? arg.channel,
    arg.symbol ?? arg.instId,
    arg.interval,
  ]) {
    // What is about everything says so in one place and not in another.
    if (part && part !== 'default') name += (name ? ':' : '') + part
  }
  return name
}

/** `{"instType":"spot","symbol":"NOPEUSDT","topic":"books"} doesn't exist` */
function argIn(words: string): Arg | undefined {
  const [found] = /^\{.*\}/.exec(words) ?? []
  return found ? (JSON.parse(found) as Arg) : undefined
}

const NOT_LET_IN = new Set(
  '30004 30005 30011 30012 30013 30014 30015'.split(' '),
)
/** It is about to hang up, or will not hear any more of us here. */
const LOST = new Set(['30006', '30007', '30033'])

function refused({ code = '', msg = '', arg }: BitgetFrame): Array<News> {
  const number = String(code)
  if (NOT_LET_IN.has(number) || KIND_OF.get(number) === 'key')
    return [{ denied: `${msg} (${number})` }]
  if (LOST.has(number)) return [{ lost: msg }]
  const about = arg ?? argIn(msg)
  if (!about) return []
  return [{ on: nameOf(about), refused: msg }]
}

const spell = (op: 'subscribe' | 'unsubscribe') => (args: Array<Arg>) => [
  JSON.stringify({ op, args }),
]

/** Its manual says milliseconds, and its examples show the seconds it takes. */
function signIn(key: Key, at: number): string {
  const timestamp = String(Math.floor(at / 1_000))
  const args = [
    {
      apiKey: key.apiKey,
      passphrase: key.passphrase,
      timestamp,
      sign: seal(key, `${timestamp}GET/user/verify`),
    },
  ]
  return JSON.stringify({ op: 'login', args })
}

/** `read` gets what it tells of a topic, by the name of that topic. */
export const socket = (
  generation: 'v2' | 'v3',
  door: 'public' | 'private',
  read: (frame: Required<BitgetFrame>, on: string) => Array<News>,
): SocketRule => ({
  url: ({ paper }) =>
    `wss://${paper ? 'wspap' : 'ws'}.bitget.com/${generation}/ws/${door}`,
  // It hangs up after two minutes without one.
  ping: { everyMs: 25_000, frame: () => 'ping' },
  // It takes more, and says that those with fewer than 50 are the ones that last.
  room: 45,
  // 4096 letters at a time, and ten messages a second.
  perFrame: 20,
  pace: { frames: 8, perMs: 1_000 },
  join: spell('subscribe'),
  leave: spell('unsubscribe'),
  read: (frame: BitgetFrame | 'pong') => {
    if (frame === 'pong') return ['pong']
    const { event, arg, data } = frame
    if (event === 'login') return ['ready']
    if (event === 'error') return refused(frame)
    if (!arg) return []
    const on = nameOf(arg)
    if (event === 'subscribe') return [{ on, joined: true }]
    return data ? read(frame as Required<BitgetFrame>, on) : []
  },
})

/** The connection of an account. */
export const ownSocket = (
  generation: 'v2' | 'v3',
  read: (frame: Required<BitgetFrame>, on: string) => Array<News>,
): SocketRule => ({ ...socket(generation, 'private', read), signIn })
