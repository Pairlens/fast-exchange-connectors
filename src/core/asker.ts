// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Asks an exchange something: within its budget, never twice at the same time,
 * and with one kind of answer when it says no.
 */

import { wait } from './time'
import { ExchangeError, isExchangeError, isFinal } from '../errors'
import { readJson } from './json'
import { createRequestLimiter } from './limiter'
import type { RequestLimiter } from './limiter'
import type { Ask, Asks, ExchangeFile, Signature, Where } from '../format'
import { webRequests, type RequestNetwork } from '../network'
import type { ErrorKind, Trouble } from '../errors'

const TIMEOUT_MS = 15_000
// Requests with the default timeout already arrive in deadline order. Only
// the earliest needs a timer. Completion unlinks its own signal in O(1).
type Deadline = {
  stop: AbortController
  at: number
  prev?: Deadline
  next?: Deadline
  timer?: ReturnType<typeof setTimeout>
}
let first: Deadline | undefined
let last: Deadline | undefined
let alarm: ReturnType<typeof setTimeout> | undefined
let checking = false

function unlink(d: Deadline) {
  if (d.prev) d.prev.next = d.next
  else first = d.next
  if (d.next) d.next.prev = d.prev
  else last = d.prev
  d.prev = d.next = undefined
}
function expire() {
  while (first) {
    const left = first.at - performance.now()
    if (left > 0) {
      alarm = setTimeout(expire, Math.ceil(left))
      return
    }
    const expired = first
    unlink(expired)
    expired.stop.abort()
  }
  alarm = undefined
}

function clearIdle() {
  checking = false
  if (!first && alarm !== undefined) {
    clearTimeout(alarm)
    alarm = undefined
  }
}

function watch(stop: AbortController, ms = TIMEOUT_MS): Deadline {
  if (ms !== TIMEOUT_MS)
    return { stop, at: 0, timer: setTimeout(() => stop.abort(), ms) }
  const entry: Deadline = {
    stop,
    at: performance.now() + ms,
    prev: last,
    next: undefined,
  }
  if (last) last.next = entry
  else first = entry
  last = entry
  if (alarm === undefined) {
    alarm = setTimeout(expire, ms)
    // Share an alarm across a burst but don't keep a server running after
    // all requests finish. A browser page can leave the idle alarm alone.
    if (!webRequests.isWebPage && !checking) {
      checking = true
      setTimeout(clearIdle, 0)
    }
  }
  return entry
}

function finished(d: Deadline) {
  if (d.timer !== undefined) clearTimeout(d.timer)
  else if (!d.stop.signal.aborted) {
    unlink(d)
    if (!first && !checking && !webRequests.isWebPage) clearIdle()
  }
}

/** How long to stay away after a "too many requests" that did not say. */
const COOL_OFF_MS = 10_000
/** A list this long is an exchange that sends the same page again and again. */
const MOST_PAGES = 100
/** An exchange that says it is asked too often, and that this is over soon. */
const SOON_MS = 3_000
/** How often a question waits for that, before whoever asked hears of it. */
const WAITS = 3
/** How long before what was sent back unread is sent again, each time. */
const SEND_AGAIN_MS = [20, 100, 400]

/** With `leaves` it says where to only when its turn has come. */
type Leaving = Ask<unknown> & { leaves?: () => string }

export type Signer = (ask: Ask<unknown>) => Signature | Promise<Signature>

export type Asker = <T>(ask: Ask<T>, sign?: Signer) => Promise<T>

/** Several requests that make one answer.
 * @internal
 */
export async function askAll<T, TAsk>(
  ask: (one: TAsk) => Promise<unknown>,
  { asks, more, evenSome, read }: Asks<T, TAsk>,
  unreadable: (cause: unknown) => ExchangeError,
): Promise<T> {
  const all = (each: Array<TAsk>): Promise<Array<unknown>> => {
    const answers = each.map((one) => ask(one))
    return evenSome ? those(answers) : Promise.all(answers)
  }
  const answers = await all(asks)
  if (more) answers.push(...(await all(more(answers))))
  try {
    return read(answers)
  } catch (cause) {
    throw unreadable(cause)
  }
}

/** The answers that came, and null for each that did not. */
async function those(
  answers: Array<Promise<unknown>>,
): Promise<Array<unknown>> {
  const all = await Promise.allSettled(answers)
  if (
    all[0]?.status === 'rejected' &&
    all.every((each) => each.status === 'rejected')
  )
    throw all[0].reason
  return all.map((each) => (each.status === 'fulfilled' ? each.value : null))
}

/** What nobody can send in a header, `fetch` refuses before anything leaves. */
const BAD_HEADER = /[^\t\x20-\x7e\x80-\xff]/

/** @internal */
export type AskerOptions = {
  file: ExchangeFile
  network: RequestNetwork
  where: Where
  trouble: (kind: ErrorKind, message: string, more?: Trouble) => ExchangeError
  unreadable: (cause?: unknown) => ExchangeError
  timeoutMs?: number
}

/** @internal */
export function createAsker(options: AskerOptions): Asker {
  const { file, network, where, trouble, unreadable } = options
  const budgets = new Map<string, RequestLimiter>()
  const budgetOf = (to: string): RequestLimiter => {
    const { weight, perMs, eachPath, refills } = file.budget
    const path = eachPath ? to.split('?')[0] : ''
    const there = budgets.get(path)
    if (there) return there
    const made = createRequestLimiter({
      capacity: weight,
      windowMs: perMs,
      refills,
    })
    budgets.set(path, made)
    return made
  }
  /** What is on its way, so the same question asked twice goes out once. */
  const underway = new Map<string, Promise<unknown>>()

  const home = (): string => {
    const found = file.rest(where)
    if (found !== null) return found
    throw trouble('refused', `${file.name} has no test network`)
  }

  function fetchAnswer<T>(
    ask: Ask<T>,
    from: string,
    sign: Signer,
    direct: true,
  ): Promise<T>
  function fetchAnswer(
    ask: Leaving,
    from: string,
    sign?: Signer,
    direct?: boolean,
    sentBack?: number,
  ): Promise<unknown>
  function fetchAnswer(
    ask: Leaving,
    from: string,
    sign?: Signer,
    direct = false,
    sentBack = 0,
  ): Promise<unknown> {
    if ((ask.needsApp || file.needsApp) && network.isWebPage) {
      if (typeof ask.needsApp === 'object') {
        const answer = Promise.resolve(ask.needsApp.answers)
        return direct ? answer.then((said) => read(ask, said)) : answer
      }
      throw trouble('needs-app', `${file.name} lets no web page read this`)
    }
    const budget = budgetOf(ask.to)
    if (!ask.urgent)
      return budget
        .acquire(ask.weight, ask.canWait)
        .then(() => send(ask, from, sign, direct, sentBack, budget))
    budget.spend(ask.weight)
    return send(ask, from, sign, direct, sentBack, budget)
  }

  async function send(
    ask: Leaving,
    from: string,
    sign: Signer | undefined,
    direct: boolean,
    sentBack: number,
    budget: RequestLimiter,
  ): Promise<unknown> {
    // Sign after admission. Urgent requests can reach fetch without yielding.
    let { to, headers, body } = ask
    if (sign) {
      const result = sign(ask)
      const signed = 'then' in result ? await result : result
      to = signed.to
      // An omitted field keeps its original value. Explicit undefined clears it.
      if (Object.hasOwn(signed, 'headers')) headers = signed.headers
      if (Object.hasOwn(signed, 'body')) body = signed.body
    } else if (ask.leaves) to = ask.leaves()
    const url = to.startsWith('/') ? from + to : to
    const defaults = file.headers?.(where)
    const all =
      defaults && Object.keys(defaults).length
        ? { ...defaults, ...headers }
        : { ...headers }
    if (sign) {
      for (const header in all) {
        if (!Object.hasOwn(all, header) || !BAD_HEADER.test(all[header]))
          continue
        // Such as "…", or a quote that a chat has made a nicer one of.
        throw trouble(
          'key',
          `This key for ${file.name} has a character in it that no key has`,
          { unsent: true },
        )
      }
    }
    const stop = new AbortController()
    const timer = watch(stop, options.timeoutMs)
    let response: Response
    let text: string
    try {
      response = await network.fetch(url, {
        method: ask.method ?? 'GET',
        headers: all,
        body,
        signal: stop.signal,
      })
      text = await response.text()
    } catch (cause) {
      throw failed(stop, sign, cause)
    } finally {
      finished(timer)
    }

    let answer: unknown = text
    try {
      answer = readJson(text)
    } catch {
      // Fine for a page that says no. Not for one that says yes, see below.
      if (response.ok) {
        throw trouble(
          'unreadable',
          `${file.name} answered with something that is not data`,
          { status: response.status },
        )
      }
    }

    const no = file.refusal?.(response.status, answer) ?? null
    if (!no && response.ok) return direct ? read(ask, answer) : answer
    if (no?.again && sign && sentBack < SEND_AGAIN_MS.length) {
      await wait(SEND_AGAIN_MS[sentBack])
      return fetchAnswer(ask, from, sign, direct, sentBack + 1)
    }
    const kind = no?.kind ?? kindOf(response.status)
    const retryAfterMs =
      no?.retryAfterMs ??
      waitOf(response.headers.get('Retry-After')) ??
      (kind === 'busy' ? COOL_OFF_MS : undefined)
    if (kind === 'busy' && retryAfterMs) {
      budget.cooldown(retryAfterMs)
      const isQuestion = (ask.method ?? 'GET') === 'GET' && !ask.urgent
      // Only where its file knows how long that is. Anything else is a guess.
      const isSoon = (no?.retryAfterMs ?? Infinity) <= SOON_MS
      if (isQuestion && isSoon && sentBack < WAITS) {
        return fetchAnswer(ask, from, sign, direct, sentBack + 1)
      }
    }
    throw trouble(kind, sentence(file.name, kind), {
      said: no?.said ?? wordsIn(answer),
      status: response.status,
      retryAfterMs,
    })
  }

  function failed(
    stop: AbortController,
    sign: Signer | undefined,
    cause: unknown,
  ) {
    const mayBeNo = sign && network.isWebPage && file.account?.hidesNo
    return trouble(
      'network',
      stop.signal.aborted
        ? `${file.name} did not answer in time`
        : mayBeNo
          ? `${file.name} could not be reached, or it did not accept the key. A web page cannot tell which`
          : `${file.name} could not be reached`,
      { cause },
    )
  }
  /** All of a list, or nothing: half of it would look like all of it. */
  const fetchPages = async (
    ask: Ask<unknown>,
    next: NonNullable<Ask<unknown>['next']>,
    from: string,
    sign?: Signer,
  ): Promise<Array<unknown>> => {
    const pages: Array<unknown> = []
    let to: string | null = ask.to
    while (to !== null) {
      if (pages.length === MOST_PAGES) throw unreadable()
      const page = await fetchAnswer({ ...ask, to }, from, sign)
      pages.push(page)
      try {
        to = next(page, to)
      } catch (cause) {
        throw unreadable(cause)
      }
    }
    return pages
  }

  type Group = { names: Set<string>; answer: Promise<unknown> }
  /** Those that have not left yet, and whom others can still join. */
  const gathering = new Map<string, Group>()

  const fetchTogether = async (
    ask: Ask<unknown>,
    { name, most, to }: NonNullable<Ask<unknown>['together']>,
    from: string,
  ): Promise<unknown> => {
    const key = from + to([])
    let group = gathering.get(key)
    if (!group || group.names.size >= most) {
      const names = new Set<string>()
      const leaves = () => {
        if (gathering.get(key) === group) gathering.delete(key)
        return to([...names])
      }
      // Requests can still join this group while it waits for its budget.
      const answer = wait(0).then(() => fetchAnswer({ ...ask, leaves }, from))
      group = { names, answer }
      gathering.set(key, group)
    }
    const { names, answer } = group
    names.add(name)
    try {
      return await answer
    } catch (error) {
      // It may have said no to all because of one of them.
      const isAboutOne = isExchangeError(error) && error.kind === 'refused'
      if (names.size === 1 || !isAboutOne) throw error
      return fetchAnswer(ask, from)
    }
  }

  async function shared<T>(ask: Ask<T>, from: string) {
    const key = `${ask.method} ${from}${ask.to} ${ask.body ?? ''}`
    let answer = underway.get(key)
    if (!answer) {
      answer = ask.next
        ? fetchPages(ask, ask.next, from)
        : ask.together
          ? fetchTogether(ask, ask.together, from)
          : fetchAnswer(ask, from)
      underway.set(key, answer)
    }
    try {
      return await answer
    } finally {
      if (underway.get(key) === answer) underway.delete(key)
    }
  }
  function read<T>(ask: Ask<T>, said: unknown) {
    try {
      return ask.read(said)
    } catch (cause) {
      if (cause instanceof ExchangeError) throw cause
      throw unreadable(cause)
    }
  }

  return function ask<T>(question: Ask<T>, sign?: Signer): Promise<T> {
    let answer: Promise<T>
    try {
      const from = question.to.startsWith('/') ? home() : ''
      // Only a signed, single-page request has a single reader. Read its
      // reply at the transport boundary without an extra promise per order.
      const next = sign && question.next
      if (sign && !next) answer = fetchAnswer(question, from, sign, true)
      else {
        const one = next
          ? fetchPages(question, next, from, sign)
          : shared(question, from)
        answer = one.then((said) => read(question, said))
      }
    } catch (error) {
      answer = Promise.reject(error)
    }
    if (!question.orElse) return answer
    return answer.catch((error: unknown) => {
      if (!isFinal(error) || error.said === null) throw error
      const other = question.orElse?.(error.said)
      if (!other) throw error
      return 'answer' in other ? other.answer : ask(other, sign)
    })
  }
}

/** A short answer that is not data is what the exchange has to say. */
function wordsIn(answer: unknown): string | undefined {
  if (typeof answer !== 'string') return undefined
  const words = answer.trim()
  return words && words.length < 200 && !words.startsWith('<')
    ? words
    : undefined
}

function kindOf(status: number): ErrorKind {
  if (status === 429 || status === 418) return 'busy'
  if (status === 451) return 'region'
  if (status === 401) return 'key'
  // 408 is an exchange that gave up waiting for itself, and may have done it.
  if (status === 408 || status >= 500) return 'network'
  return 'refused'
}

const reasons: Partial<Record<ErrorKind, string>> = {
  busy: 'was asked too often and wants a break',
  region: 'does not serve this region',
  key: 'did not accept the key',
  network: 'has trouble of its own right now',
  unlisted: 'does not have this market',
  gone: 'has no such open order',
}

/** @internal */
export function sentence(name: string, kind: ErrorKind): string {
  return `${name} ${reasons[kind] ?? 'said no'}`
}

/** A `Retry-After` header: seconds, or a moment. */
function waitOf(header: string | null): number | undefined {
  if (!header) return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const moment = Date.parse(header)
  return Number.isNaN(moment) ? undefined : Math.max(0, moment - Date.now())
}

function done() {}

/**
 * Lets what only reads go out one after the other, for an exchange whose
 * signatures count up: of two that leave together the second may arrive first,
 * and then the other one is refused. An order waits for none of that.
 * @internal
 */
export function inTurn(ask: Asker): Asker {
  const orders = new Set<Promise<unknown>>()
  let reads: Promise<void> = Promise.resolve()
  return <T>(question: Ask<T>, sign?: Signer): Promise<T> => {
    if (!sign) return ask(question)
    if (question.urgent) {
      const order = ask(question, sign)
      const finish = () => {
        orders.delete(over)
      }
      const over = order.then(finish, finish)
      orders.add(over)
      return order
    }
    const read = reads
      .then(() => (orders.size ? Promise.all(orders) : undefined))
      .then(() => ask(question, sign))
    reads = read.then(done, done)
    return read
  }
}
