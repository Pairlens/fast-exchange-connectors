// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Somebody's account at an exchange: the key is looked at, what has to be known
 * first is asked, and everything the account says or asks is signed with it.
 *
 * The file of an exchange brings this along (`withAccount`), and the exchange
 * itself does not know it. So an app that shows prices and places no orders has
 * none of it in its bundle.
 */

import { isExchangeError } from '../errors'
import { walk, worstFromBook, notPassed } from './order'
import {
  createAccount,
  margin,
  orderFills,
  say,
  look,
  type AccountTools,
} from './account'
import { askAll, inTurn } from './asker'
import { forgetKey } from './hmac'
import { createLater } from './later'
import { fullBook } from './watch'
import type { ErrorKind, ExchangeError, Trouble } from '../errors'
import type {
  AccountFile,
  Ask,
  ExchangeFile,
  Signature,
  SocketRule,
  Topic,
  Where,
} from '../format'
import type { Network } from '../network'
import type { Key, Market, MarketKind } from '../types'
import type { Account } from './account'
import type { Asker, Signer } from './asker'
import type { MarketLike } from './exchange'
import type { TopicPool } from './pool'

/** How an account asks and signs, on connections of its own. */
export type OwnWay = {
  ask?: Asker
  sign?: Signer
  signIn?: (rule: SocketRule) => string
}

/** What the exchange lends an account. */
export type Host = {
  file: ExchangeFile
  network: Network
  where: Where
  kinds: Array<MarketKind>
  onError?: (error: ExchangeError) => void
  ask: Asker
  trouble: (kind: ErrorKind, message: string, more?: Trouble) => ExchangeError
  broken: (error: unknown) => ExchangeError
  unreadable: (cause: unknown) => ExchangeError
  /** The markets of these names, and as many others as it knows. */
  named: (ids: Array<string>, isMissing?: boolean) => Promise<Array<Market>>
  find: (which: MarketLike) => Promise<Market>
  poolIn: (
    among: Map<string, TopicPool>,
    from: Where,
    own: OwnWay,
  ) => (topic: Pick<Topic, 'socket'>) => TopicPool
  /** These connections are closed for good. */
  forget: (pool: TopicPool) => void
}

export type OpenAccount = (
  host: Host,
  rules: AccountFile,
  asked: { key: Key | (() => Promise<Key>); region?: string },
  onClose: () => void,
) => Account

const openAccount: (
  tools: AccountTools,
  ...args: Parameters<OpenAccount>
) => Account = (tools, host, rules, { key: given, region }, onClose) => {
  const { file, network, where, ask, trouble, unreadable } = host
  const checked = (one: Key): Key => {
    const missing = rules.keyFields.find((field) => !one[field])
    const wrong = missing
      ? `A key for ${file.name} needs its ${missing}`
      : rules.keyTrouble?.(one)
    if (wrong) throw trouble('key', wrong)
    return one
  }
  const isLater = typeof given === 'function'
  /** With what `about` says, once that was asked. */
  let key = isLater ? {} : checked(given)

  /** Its own country does not move when somebody goes on a trip. */
  const home: Where = region === undefined ? where : { ...where, region }
  let closed = false
  let lastMoment = 0
  const moment = () => (lastMoment = Math.max(Date.now(), lastMoment + 1))
  // Without the reason, which could have the key in it.
  const cannotSign = () =>
    trouble('key', `This key for ${file.name} cannot sign`, { unsent: true })
  const finishSign = (signed?: Signature): Signature => {
    // An earlier request can still be waiting for its budget at close.
    if (closed) forgetKey(key)
    if (!signed) throw cannotSign()
    return signed
  }
  const failSign = () => finishSign()
  const sign: Signer = (question) => {
    const barred = network.isWebPage && rules.needsApp?.(home)
    if (barred) {
      throw trouble('needs-app', `${file.name} lets no web page into ${barred}`)
    }
    try {
      const sent = rules.sign(question, key, moment(), home)
      return 'then' in sent
        ? Promise.resolve(sent).then(finishSign, failSign)
        : finishSign(sent)
    } catch {
      return failSign()
    }
  }
  const signIn = (rule: SocketRule): string => {
    try {
      return rule.signIn?.(key, moment(), home) ?? ''
    } catch {
      throw cannotSign()
    }
  }
  /** What the exchange said of a key it does not want to see again so soon. */
  let wrongKey: { error: ExchangeError; until: number } | null = null
  const remember = (error: unknown): never => {
    if (isExchangeError(error) && error.kind === 'key' && error.retryAfterMs) {
      wrongKey = { error, until: Date.now() + error.retryAfterMs }
    }
    throw error
  }
  const askWithKey: Asker = (question, by) =>
    by && wrongKey && Date.now() < wrongKey.until
      ? Promise.reject(wrongKey.error)
      : ask(question, by).catch(remember)
  const own = new Map<string, TopicPool>()
  const asks = rules.inTurn ? tools.inTurn!(askWithKey) : askWithKey
  const mode = where.paper ? 'paper' : 'live'
  const end = (): void => {
    closed = true
    forgetKey(key)
    onClose()
    for (const each of own.values()) {
      each.close()
      host.forget(each)
    }
  }
  const open = (of: AccountFile) => {
    if (where.paper && rules.tryOut && !of.tryOut) {
      // It would be a real one.
      throw trouble('refused', `${file.name} takes no paper order from here`)
    }
    return createAccount({
      tools,
      host,
      file: of,
      key,
      where: home,
      mode,
      ask: asks,
      sign,
      book: async (of, levels = 1) =>
        fullBook(await ask({ ...file.book(of), urgent: true }), of, levels),
      pool: host.poolIn(own, home, { ask: asks, sign, signIn }),
      onClose: end,
    })
  }
  const { otherKind } = rules
  const isOther = otherKind?.is(home) ?? false
  const ofKind = (other: boolean) =>
    other && otherKind ? otherKind.file : rules
  const isClear = typeof isOther === 'boolean'
  if (!isLater && isClear && !ofKind(isOther).about)
    return open(ofKind(isOther))

  return createLater(host, mode, end, async () => {
    if (isLater) {
      // A previous attempt can have signed a request before it failed.
      forgetKey(key)
      try {
        key = checked(await given())
      } catch (error) {
        if (isExchangeError(error)) throw error
        throw trouble(
          'key',
          error instanceof Error ? error.message : String(error),
          { cause: error },
        )
      }
    }
    const of = ofKind(isClear ? isOther : await asks(isOther, sign))
    // Each request may need what the previous one found out.
    for (const about of of.about ?? []) {
      const question = about(key)
      if (!question) continue
      const one = <T>(each: Ask<T>) => asks(each, each.signed && sign)
      const said = await ('asks' in question
        ? askAll(one, question, unreadable)
        : one(question))
      if (typeof said === 'string') throw trouble('no-account', said)
      forgetKey(key)
      key = { ...key, ...said }
    }
    return open(of)
  })
}

type WithAccount<KeyField extends string, BrokerField extends string> = {
  account: AccountFile<KeyField, BrokerField>
  /** The connections only an account needs, next to those for prices. */
  sockets?: Record<string, SocketRule>
  /** What of an account is different at its practice site. */
  atPractice?: { account: AccountFile<KeyField, BrokerField> }
}

/**
 * An exchange that somebody can trade at: its prices, and what it takes to have
 * an account there. That comes as a function, so a bundler sees that nothing
 * happens here and leaves all of it out of an app that asks for prices only.
 * @internal
 */
export const withAccount = <
  KeyField extends string,
  BrokerField extends string,
>(
  prices: ExchangeFile<any, any>,
  accounts: () => WithAccount<KeyField, BrokerField>,
  tools: AccountTools = {},
): ExchangeFile<KeyField, BrokerField> => {
  const { account, sockets, atPractice } = accounts()
  const open = openAccount.bind(null, tools)
  const opened = (rules: AccountFile<KeyField, BrokerField>) => ({
    ...rules,
    open,
  })
  return {
    ...prices,
    account: opened(account),
    sockets: { ...prices.sockets, ...sockets },
    ...(atPractice
      ? {
          atPractice: {
            ...prices.atPractice,
            account: opened(atPractice.account),
          },
        }
      : {}),
  }
}

/** Keep the rules for changing margin out of a spot-only page.
 * @internal
 */
export const withLeverage = <
  KeyField extends string,
  BrokerField extends string,
>(
  prices: ExchangeFile<any, any>,
  accounts: () => WithAccount<KeyField, BrokerField>,
  tools?: AccountTools,
): ExchangeFile<KeyField, BrokerField> =>
  withAccount(prices, accounts, { ...tools, margin })

/** A custom account file can use either kind of socket and all book checks. */
export const withAllTools = <
  KeyField extends string,
  BrokerField extends string,
>(
  prices: ExchangeFile<any, any>,
  accounts: () => WithAccount<KeyField, BrokerField>,
): ExchangeFile<KeyField, BrokerField> =>
  withLeverage(prices, accounts, {
    say,
    look,
    walk,
    worstFromBook,
    notPassed,
    inTurn,
    orderFills,
  })
