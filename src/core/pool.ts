// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Every topic of one of an exchange's sockets, on as many connections as that
 * takes.
 *
 * A topic is asked for once, however many want it, and given back when the last
 * one leaves. What is asked for in the same moment goes out together, in frames
 * of the size the exchange takes and no faster than it allows: a board that
 * opens asks for dozens of things at once, and an exchange that is asked in
 * dozens of frames hangs up.
 */

import {
  asExchangeError,
  ExchangeError,
  isExchangeError,
  isTemporary,
} from '../errors'
import { readJson } from './json'
import { createRequestLimiter } from './limiter'
import { createSocket, retryDelay, type Socket } from './socket'
import type {
  Badge,
  Line,
  News,
  SocketAddress,
  SocketRule,
  Topic,
} from '../format'
import type { ErrorKind } from '../errors'
import type { Network, SocketMessage } from '../network'

/** How long a join waits for others to go along with it. */
const GATHER_MS = 10
const READY_TIMEOUT_MS = 10_000
/** An address that could not be asked for again is asked for after this long. */
const ADDRESS_RETRY_MS = 60_000
/** The numbers below are for the files, which may give their topics some. */
const FIRST_NUMBER = 1_001

export type LineState =
  /** Connected, and the topic has been asked for. */
  | { is: 'asked' }
  /**
   * No connection. The next try is after this long, and `since` is when the
   * last word came in on the old one. 0 when there never was one.
   */
  | { is: 'waiting'; retryInMs: number; error: ExchangeError; since: number }

/** News about a topic. */
export type Heard = Extract<News, { on: string }>

export type Listener = {
  hear: (news: Heard) => void
  line: (state: LineState) => void
}

/** @internal */
export type PoolOptions = {
  exchange: string
  rule: SocketRule
  network: Network
  /** Works out the address, asking the exchange first where that is needed. */
  address: () => Promise<SocketAddress>
  /** Goes on with the address there is. See `SocketAddress.keep`. */
  keep?: (address: SocketAddress) => Promise<void>
  /** The frame that says whose connection it is, for an account. */
  signIn?: () => string
  /** The time between a ping and its answer. */
  onLatency?: (ms: number) => void
  /** Something that nobody waits for went wrong: a frame nobody could read. */
  onError?: (error: ExchangeError) => void
}

class Channel extends Set<Listener> {
  constructor(readonly topic: Topic) {
    super()
  }
}

type Request = (
  exchange: string,
  number: number,
  pending: Map<number, Said>,
  socket: Socket,
  badge: () => Badge,
) => Promise<unknown>

type Said = {
  send: () => void
  answer: (said: unknown) => void
  fail: (error: ExchangeError) => void
}

export type TopicPool = {
  listen: (topic: Topic, listener: Listener) => () => void
  /** One request, sent once. A lost answer never causes a second send. */
  request: (send: Request) => Promise<unknown>
  /** Ask again after a gap in a book. */
  again: (topic: Topic) => void
  restart: () => void
  close: () => void
}

type Wire = TopicPool & { topics: Map<string, Channel> }

/** @internal */
export function createPool(opts: PoolOptions): TopicPool {
  const { rule, network, exchange, keep, signIn } = opts
  const wires: Array<Wire> = []
  const homes = new Map<string, Wire>()
  const pace =
    rule.pace &&
    createRequestLimiter({
      capacity: rule.pace.frames,
      windowMs: rule.pace.perMs,
    })
  let nextNumber = FIRST_NUMBER
  let closed = false
  const isClosed = () =>
    new ExchangeError(
      'closed',
      exchange,
      'This connection to the exchange was closed',
    )

  function open(): Wire {
    // One registry serves both incoming messages and reconnects. A drop
    // on this wire only fails requests that went out on this wire.
    const topics = new Map<string, Channel>()
    const pending = new Map<number, Said>()
    const join = new Map<string, Topic>()
    const leave = new Map<string, Topic>()
    let gathering: ReturnType<typeof setTimeout> | undefined
    let again: ReturnType<typeof setTimeout> | undefined
    let replacing = false
    let address: SocketAddress | undefined
    let kept: SocketAddress | undefined
    let badge: Badge = { token: '' }
    let line: Line
    let lastError: unknown
    let welcomed = false
    let whenReady: (() => void) | undefined

    function deliver(news: Heard): void {
      const group = topics.get(news.on)
      if (group) for (const listener of group) listener.hear(news)
    }

    function refuse(said: string, kind: ErrorKind): void {
      for (const on of [...topics.keys()]) deliver({ on, refused: said, kind })
    }

    function failAll(
      error: ExchangeError,
      calls: Iterable<Said> = pending.values(),
    ): void {
      for (const call of calls) call.fail(error)
    }

    function read(data: SocketMessage): void {
      if (address?.keep) kept = address
      let news: Array<News>
      try {
        news = rule.read(parse(data, rule.unpack), line)
      } catch (cause) {
        opts.onError?.(
          new ExchangeError(
            'unreadable',
            exchange,
            'The exchange sent something that could not be read',
            { cause },
          ),
        )
        return
      }
      for (const each of news) {
        if (each === 'pong') socket.pong()
        else if (each === 'ready') {
          welcomed = true
          whenReady?.()
        } else if ('on' in each) deliver(each)
        else if ('answers' in each) pending.get(each.answers)?.answer(each.said)
        else if ('denied' in each) {
          refuse(each.denied, 'key')
          failAll(
            new ExchangeError(
              'key',
              exchange,
              'The exchange did not accept the key',
              { said: each.denied },
            ),
          )
          return
        } else if ('lost' in each) {
          lastError = new ExchangeError(
            'network',
            exchange,
            'The exchange ended the connection',
            { said: each.lost },
          )
          socket.reset()
          return
        }
      }
    }

    // Renew an address before it runs out. An old request may finish
    // after a region change, in which case the new address wins.
    function renew(current: SocketAddress, ms = current.againEveryMs): void {
      clearTimeout(again)
      if (!ms || closed) return
      again = setTimeout(async () => {
        if (!socket.open) return
        const original = line
        const same = current.keep && keep
        try {
          const fresh = same
            ? await same(current).then(() => current)
            : await opts.address()
          if (original !== line || !socket.open) return
          if (fresh.url !== current.url) return socket.reset()
          setAddress(fresh)
        } catch (error) {
          if (original !== line || !socket.open) return
          if (same && !isTemporary(error)) socket.reset()
          else renew(current, ADDRESS_RETRY_MS)
        }
      }, ms)
    }

    function setAddress(current: SocketAddress) {
      address = current
      badge = { token: current.token ?? '' }
      renew(current)
    }

    async function url(): Promise<string> {
      // Only a connection that actually spoke can lend us its address.
      try {
        let next: SocketAddress | undefined
        if (kept && keep) {
          const old = kept
          try {
            await keep(old)
            next = old
          } catch (error) {
            if (isTemporary(error)) throw error
          }
          kept = undefined
        }
        next ??= await opts.address()
        setAddress(next)
        // Set this before connect. An adapter may deliver a frame as it opens.
        welcomed = false
        line = { answer: (data) => socket.send(data), notes: new Map() }
        join.clear()
        leave.clear()
        lastError = null
        return next.url
      } catch (error) {
        if (isAboutKey(error)) refuse(error.said ?? error.message, error.kind)
        throw error
      }
    }

    function authenticate(): Promise<void> {
      // A server can say hello before connect resolves. A login still
      // needs its own reply, after its frame has gone out.
      if (welcomed && !signIn) return Promise.resolve()
      whenReady?.()
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          whenReady = undefined
          reject(
            new ExchangeError(
              'network',
              exchange,
              'The exchange opened a connection and never said that it was ready',
            ),
          )
        }, READY_TIMEOUT_MS)
        whenReady = () => {
          clearTimeout(timer)
          whenReady = undefined
          resolve()
        }
        if (signIn) socket.send(signIn())
      })
    }

    const socket = createSocket({
      connect: network.connect,
      url,
      onMessage: read,
      ping: rule.ping && {
        intervalMs: () => address?.pingEveryMs ?? rule.ping!.everyMs,
        frame: rule.ping.frame,
      },
      login: rule.waits || signIn ? authenticate : undefined,
      cancel: () => whenReady?.(),
      delay: retryDelay,
      wake: network.wake,
      silenceMs: rule.silenceMs,
      onLatency: opts.onLatency,
      onError(error) {
        lastError = error
      },
      retry(retryInMs) {
        // An order placed after the disconnect belongs to the next socket.
        const lost = [...pending.values()]
        // The reason may only be known when the connect attempt settles.
        queueMicrotask(() => {
          if (closed) return
          const error = asExchangeError(
            lastError,
            exchange,
            lastError
              ? 'The exchange could not be reached'
              : 'The connection to the exchange broke',
          )
          failAll(error, lost)
          const state: LineState = {
            is: 'waiting',
            retryInMs,
            error,
            since: socket.since,
          }
          for (const group of topics.values()) tell(group, state)
        })
      },
      wanted: () => topics.size + pending.size > 0,
      restore() {
        for (const group of topics.values()) want(group)
        for (const call of pending.values()) call.send()
      },
    })

    function tell(group: Channel, state: LineState): void {
      for (const listener of [...group]) listener.line(state)
    }

    function want(group: Channel): void {
      // Somebody returning before the leave frame goes out still needs a
      // new subscription, as only its first message may have a whole book.
      join.set(group.topic.name, group.topic)
      tell(group, { is: 'asked' })
      gather()
    }

    function send(group: Map<string, Topic>, spell: SocketRule['join']): void {
      if (!group.size) return
      const asks = Array.from(group.values(), (topic) => topic.ask)
      group.clear()
      const size = rule.perFrame ?? asks.length
      const sentOn = line
      for (let at = 0; at < asks.length; at += size) {
        const part = size >= asks.length ? asks : asks.slice(at, at + size)
        for (const frame of spell(part, badge, line)) {
          if (!pace) socket.send(frame)
          else
            void pace.acquire().then(() => {
              if (sentOn === line) socket.send(frame)
            })
        }
      }
    }

    // A replacement names every topic on the wire, as of the moment the
    // frame may actually leave. Ordinary joins and leaves go out in batches.
    function gather(): void {
      gathering ??= setTimeout(async () => {
        gathering = undefined
        if (!rule.replaces) {
          send(leave, rule.leave)
          send(join, rule.join)
          return
        }
        if (replacing) return
        replacing = true
        await pace?.acquire()
        replacing = false
        if (!socket.ready || !topics.size) return
        join.clear()
        leave.clear()
        const asks = Array.from(topics.values(), (group) => group.topic.ask)
        for (const frame of rule.join(asks, badge, line)) socket.send(frame)
      }, GATHER_MS)
    }

    const wire: Wire = {
      topics,
      listen(topic, listener) {
        const { name } = topic
        let group = topics.get(name)
        if (!group) {
          group = new Channel(topic).add(listener)
          homes.set(name, wire)
          topics.set(name, group)
          if (socket.ready) want(group)
          else void socket.start()
        } else group.add(listener)
        return () => {
          if (!group.delete(listener) || group.size || closed) return
          topics.delete(name)
          homes.delete(name)
          if (socket.ready && !join.delete(name)) {
            leave.set(name, group.topic)
            gather()
          }
          socket.idle()
        }
      },
      request(send) {
        return send(exchange, nextNumber++, pending, socket, () => badge)
      },
      again(topic) {
        if (!socket.ready) return
        leave.set(topic.name, topic)
        join.set(topic.name, topic)
        gather()
      },
      restart() {
        kept = undefined
        socket.reset()
      },
      close() {
        failAll(isClosed())
        clearTimeout(gathering)
        clearTimeout(again)
        socket.close()
        topics.clear()
      },
    }
    wires.push(wire)
    return wire
  }

  return {
    listen(topic, listener) {
      if (closed) throw isClosed()
      const room = rule.room ?? Infinity
      const wire =
        homes.get(topic.name) ??
        wires.find((each) => each.topics.size < room) ??
        open()
      return wire.listen(topic, listener)
    },
    request(send) {
      if (closed) return Promise.reject(isClosed())
      return (wires[0] ?? open()).request(send)
    },
    again(topic) {
      homes.get(topic.name)?.again(topic)
    },
    restart() {
      for (const wire of wires) wire.restart()
    },
    close() {
      closed = true
      for (const wire of wires) wire.close()
      wires.length = 0
      homes.clear()
    },
  }
}

const isAboutKey = (error: unknown): error is ExchangeError =>
  isExchangeError(error) && (error.kind === 'key' || error.kind === 'needs-app')

/** Only an account that asks on its socket needs a pending request.
 * Its badge is the one in effect at send time, after login.
 * @internal
 */
export function sayOn(
  pool: TopicPool,
  frame: (number: number, badge: Badge) => string,
  withinMs: number,
): Promise<unknown> {
  return pool.request(
    (exchange, number, pending, socket, badge) =>
      new Promise((resolve, reject) => {
        let sent = false
        const over = () => {
          clearTimeout(timer)
          pending.delete(number)
          socket.idle()
        }
        const call: Said = {
          send() {
            if (sent || !socket.ready) return
            try {
              const text = frame(number, badge())
              // A custom transport may reply or drop inline. Once send is
              // called the outcome is uncertain even if that call throws.
              sent = true
              socket.send(text)
            } catch {
              call.fail(
                new ExchangeError(
                  'network',
                  exchange,
                  'The request could not be sent',
                ),
              )
            }
          },
          answer(value) {
            if (!sent) return
            over()
            resolve(value)
          },
          fail(error) {
            over()
            reject(sent ? error : unsent(error))
          },
        }
        const timer = setTimeout(
          () =>
            call.fail(
              new ExchangeError(
                'network',
                exchange,
                'The exchange did not answer in time',
              ),
            ),
          withinMs,
        )
        pending.set(number, call)
        if (socket.ready) call.send()
        else void socket.start()
      }),
  )
}

const unsent = (error: ExchangeError): ExchangeError =>
  new ExchangeError(error.kind, error.exchange, error.message, {
    said: error.said ?? undefined,
    cause: error,
    unsent: true,
  })

const utf8 = new TextDecoder()

/** { and }, or [ and ]. */
const isJson = (first: number, last: number): boolean =>
  (first === 123 && last === 125) || (first === 91 && last === 93)

function parse(data: SocketMessage, unpack?: SocketRule['unpack']): unknown {
  if (typeof data !== 'string') {
    const bytes = new Uint8Array(data)
    if (unpack) return parse(unpack(bytes))
    // Some send plain JSON that way (KuCoin). Anything else is packed.
    return isJson(bytes[0], bytes[bytes.length - 1])
      ? readJson(utf8.decode(bytes))
      : bytes
  }
  const first = data.charCodeAt(0)
  // Anything else is a word, like 'pong'.
  if (first !== 123 && first !== 91) return data
  return readJson(data)
}
