// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { createHash, createHmac } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  setSystemTime,
} from 'bun:test'
import { createExchange } from '../core/exchange'
import { binance } from '../exchanges/binance'
import { bitget } from '../exchanges/bitget'
import { bybit } from '../exchanges/bybit'
import { coinbase } from '../exchanges/coinbase'
import { gate } from '../exchanges/gate'
import { hyperliquid } from '../exchanges/hyperliquid'
import { kucoin } from '../exchanges/kucoin'
import { okx } from '../exchanges/okx'
import { polymarket } from '../exchanges/polymarket'
import { EVERY, LIVE } from './every-exchange'
import { FakeNet } from './pretend'
import type { Exchange } from '../core/exchange'
import type { AccountFile, Ask, OrderOut, Question, Say } from '../format'
import type { Broker } from '../types'
import type { Kit } from './every-exchange'

let open: Exchange | null = null
afterEach(() => open?.close())

const AT = 1_798_605_000_000
const ID = '6d1b345e-2821-40e2-ad83-4ecb18a06876'

const orderOf = (
  { market }: Kit,
  account: AccountFile,
  broker: Broker | null,
  more: Partial<OrderOut>,
): OrderOut => ({
  id: account.ownId(ID, broker),
  at: AT,
  market,
  side: 'buy',
  type: 'limit',
  size: '10',
  isMoney: false,
  price: market.kind === 'outcome' ? '0.4' : '48000',
  worth: null,
  gets: null,
  postOnly: false,
  reduceOnly: false,
  trigger: null,
  otherTrigger: null,
  exits: [],
  leverage: null,
  ...more,
})

const stop: Partial<OrderOut> = {
  side: 'sell',
  trigger: { kind: 'stop', price: '45000' },
  price: '44900',
}

// Some put the time into an order themselves, and two are compared here.
beforeAll(() => void setSystemTime(new Date(AT)))
afterAll(() => void setSystemTime())

/** `{ a: { b: 1 } }` as `{ 'a.b': 1 }`. */
function flat(value: unknown, at = ''): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return { [at]: value }
  return Object.assign(
    {},
    ...Object.entries(value).map(([name, inner]) =>
      flat(inner, at ? `${at}.${name}` : name),
    ),
  )
}

const read = (body: string): unknown => {
  try {
    return JSON.parse(body)
  } catch {
    return Object.fromEntries(new URLSearchParams(body))
  }
}

/** Everything that leaves with an order, by where it is. */
async function leaves(
  { key }: Kit,
  account: AccountFile,
  question: Question<unknown>,
  broker: Broker | null,
): Promise<Record<string, unknown>> {
  if ('frame' in question) {
    const said = (question as Say<unknown>).frame(7, { token: 'door' })
    return flat({ frame: JSON.parse(said) })
  }
  const ask = question as Ask<unknown>
  const where = { ...LIVE, broker }
  const {
    to,
    headers,
    body = '',
  } = {
    ...ask,
    ...(await account.sign(ask, key, AT, where)),
  }
  const [, query = ''] = to.split('?')
  return flat({
    header: headers,
    query: Object.fromEntries(new URLSearchParams(query)),
    body: read(body),
  })
}

const placed = (
  kit: Kit,
  broker: Broker | null,
  more: Partial<OrderOut> = {},
  account = kit.account,
) =>
  leaves(
    kit,
    account,
    account.place(orderOf(kit, account, broker, more), kit.key, {
      ...LIVE,
      broker,
    }),
    broker,
  )

const kitOf = (file: unknown): Kit => EVERY.find((kit) => kit.file === file)!

const SIGNED = /(sign|signature|signature\.[rsv])$/i

/** What is another one with a mark, but for the signature over it. */
async function markOn(
  kit: Kit,
  more: Partial<OrderOut> = {},
  account = kit.account,
): Promise<Record<string, unknown>> {
  const without = await placed(kit, null, more, account)
  const withIt = await placed(kit, kit.broker!, more, account)
  expect(Object.keys(without).filter((name) => !(name in withIt))).toEqual([])
  return Object.fromEntries(
    Object.entries(withIt).filter(
      ([name, value]) =>
        without[name] !== value && !(name in without && SIGNED.test(name)),
    ),
  )
}

describe('every exchange', () => {
  it('is in these tests', async () => {
    const paths = await readdir(new URL('../exchanges', import.meta.url))
    const files = await Promise.all(
      paths.map((path) => import(`../exchanges/${path}`) as Promise<object>),
    )
    const all = new Set(
      files.flatMap((exports) =>
        Object.values(exports)
          .filter(
            (value) =>
              typeof value === 'object' && value !== null && 'rest' in value,
          )
          .map(({ id }) => id as string),
      ),
    )
    expect(EVERY.map(({ file }) => file.id).sort()).toEqual([...all].sort())
  })
})

describe('an order of nobody', () => {
  // Every name of everything that leaves is written down. A new line in there
  // is something the exchange is told that it was not told before.
  for (const kit of EVERY) {
    it(`says to ${kit.file.name} what it is, and nothing of who sent it`, async () => {
      const names = async (more?: Partial<OrderOut>) =>
        Object.keys(await placed(kit, null, more)).sort()
      const { noTriggers, onlyLimits } = kit.account
      expect({
        limit: await names(),
        market: onlyLimits ? null : await names({ type: 'market' }),
        stop: noTriggers ? null : await names(stop),
      }).toMatchSnapshot()
    })
  }
})

it('leaves the field for one at Polymarket empty, which every order there has', async () => {
  const left = await placed(kitOf(polymarket), null)
  expect(left['body.order.builder']).toBe(`0x${'0'.repeat(64)}`)
})

describe('an order with a mark', () => {
  const { code } = kitOf(okx).broker!
  const header = (name: string) => ({ [`header.${name}`]: code })

  const marks: Array<[of: unknown, limit: object, waits?: object]> = [
    [bybit, header('X-Referer')],
    [bitget, header('X-CHANNEL-API-CODE')],
    [gate, header('X-Gate-Channel-Id')],
    [okx, { 'body.tag': code }],
  ]
  for (const [file, limit, waits = limit] of marks) {
    const kit = kitOf(file)
    it(`has it where ${kit.file.name} looks for it, and is the same otherwise`, async () => {
      expect(await markOn(kit)).toEqual(limit as never)
      expect(await markOn(kit, stop)).toEqual(waits as never)
    })
  }

  for (const kit of EVERY.filter(({ broker }) => broker)) {
    it(`is written down as it leaves for ${kit.file.name}`, async () => {
      const { noTriggers } = kit.account
      expect({
        limit: await markOn(kit),
        stop: noTriggers ? null : await markOn(kit, stop),
      }).toMatchSnapshot()
    })
  }

  it('has the same one in the other kind of account of an exchange', async () => {
    const two = EVERY.filter(
      ({ broker, account }) => broker && account.otherKind,
    )
    expect(two.length).toBeGreaterThan(2)
    for (const kit of two) {
      const other = { ...kit.account, ...kit.account.otherKind!.file }
      expect(await markOn(kit, {}, other)).toEqual((await markOn(kit)) as never)
    }
  })

  it('begins with it at Binance, whose ids have room for both', () => {
    const { ownId } = kitOf(binance).account
    const broker = { code: 'CODE12' }
    expect(ownId('short', broker)).toBe('x-CODE12short')
    const long = ownId(ID, broker)
    expect(long).toMatch(/^x-CODE12[0-9a-f]{26}$/)
    // It comes back from Binance that way, and is found by it.
    expect(ownId(long, broker)).toBe(long)
  })

  it('counts the broker prefix once and hashes the entire id when it no longer fits', () => {
    const { ownId } = kitOf(binance).account
    const exact = 'a'.repeat(34)
    expect(ownId(exact, null)).toBe(exact)
    for (const code of ['A', 'B'.repeat(14)]) {
      const prefix = `x-${code}`
      const room = 34 - prefix.length
      const fits = 'Z'.repeat(room)
      expect(ownId(fits, { code })).toBe(prefix + fits)
      expect(ownId(prefix + fits, { code })).toBe(prefix + fits)
      for (const id of [fits + '1', prefix + fits + '2', 'space here', 'λ']) {
        const hash = createHash('sha256').update(id).digest('hex')
        const sent = ownId(id, { code })
        expect(sent).toBe(prefix + hash.slice(0, room))
        expect(ownId(sent, { code })).toBe(sent)
      }
    }
  })

  it('is signed by the partner itself at KuCoin', async () => {
    const { 'header.KC-API-PARTNER-SIGN': signed, ...rest } = await markOn(
      kitOf(kucoin),
    )
    expect(rest).toEqual({
      'header.KC-API-PARTNER': 'PARTNER',
      'header.KC-API-PARTNER-VERIFY': 'true',
      'header.KC-BROKER-NAME': 'NAME',
    })
    expect(signed).toBe(
      createHmac('sha256', 'partner-secret')
        .update(`${AT}PARTNERmy-key`)
        .digest('base64'),
    )
  })
})

describe('the broker of an exchange', () => {
  const opens = (kit: Kit, broker: unknown) => () => {
    open = createExchange(kit.file, {
      network: new FakeNet().network,
      broker: broker as Broker,
    })
  }

  for (const kit of EVERY) {
    if (kit.broker) {
      it(`is taken by ${kit.file.name} when all of it is there`, () => {
        opens(kit, kit.broker)()
        const { fields } = kit.account.broker!
        for (const field of fields) {
          const { [field]: _, ...rest } = kit.broker!
          expect(opens(kit, rest)).toThrow(`needs its ${field}`)
          expect(opens(kit, { ...kit.broker, [field]: 'a b' })).toThrow()
        }
        expect(opens(kit, { ...kit.broker, fee: '1' })).toThrow('has no fee')
      })
    } else {
      it(`is refused by ${kit.file.name}, which documents none`, () => {
        expect(opens(kit, { code: 'CODE12' })).toThrow('takes no broker')
      })
    }
  }

  it('takes no more than a tenth of a percent at Hyperliquid', () => {
    const kit = kitOf(hyperliquid)
    for (const feeBps of ['0', '0.1', '2.5', '10']) {
      opens(kit, { ...kit.broker, feeBps })()
    }
    for (const feeBps of ['10.1', '11', '-1', '0.05', '1e1', '']) {
      expect(opens(kit, { ...kit.broker, feeBps })).toThrow()
    }
  })

  it('is one the types know, where there is one', () => {
    const { network } = new FakeNet()
    open = createExchange(okx, { network, broker: { code: 'CODE12' } })
    // @ts-expect-error A code is what OKX takes.
    expect(() => createExchange(okx, { broker: { name: 'me' } })).toThrow()
    expect(() =>
      // @ts-expect-error Coinbase documents no way to mark an order.
      createExchange(coinbase, { broker: { code: 'me' } }),
    ).toThrow('takes no broker')
  })
})
