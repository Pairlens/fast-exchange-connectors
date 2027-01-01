// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

/**
 * The lifetime of one socket. A standalone SocketSession holds its keys and
 * callbacks. A pool already has its own topics and pending requests, so it
 * supplies those directly. Only the owner knows what to restore on reopen.
 */
import type { SocketConnect, SocketConnection, SocketMessage } from '../network'
import type { WakeSource } from './wake'

// Someone switching between markets may come right back. Keep the socket
// open for a minute to avoid another handshake and token request.
const DEFAULT_GRACE_PERIOD_MS = 60_000
const DEFAULT_BASE_BACKOFF_MS = 1_000
const DEFAULT_MAX_BACKOFF_MS = 30_000
const DEFAULT_MAX_BACKOFF_EXPONENT = 5
const DEFAULT_STABLE_RESET_MS = 30_000

// Liveness watchdog. Derived from the ping interval when the caller doesn't
// pick a timeout: three missed pongs is decisive, and the floor keeps a chatty
// ping (KuCoin's can drop to ~18s) from arming a hair-trigger.
const LIVENESS_PING_MULTIPLIER = 3
const MIN_DERIVED_LIVENESS_TIMEOUT_MS = 45_000
// Check often enough that detection latency is a fraction of the timeout, but
// never faster than 1s for a derived timeout.
const LIVENESS_CHECK_DIVISOR = 3
const MIN_LIVENESS_CHECK_MS = 1_000
const MAX_LIVENESS_CHECK_MS = 10_000

// A change to the wall clock must not affect a round trip measurement.
function monotonicNow(): number {
  return globalThis.performance?.now() ?? Date.now()
}

export type SocketSessionOptions = {
  /**
   * Resolved at every connection. Regional endpoints can change between
   * connects, and some exchanges bootstrap the endpoint asynchronously
   * (e.g. KuCoin's token POST). A rejection is treated as a failed connect
   * and retried with backoff.
   */
  url: () => string | Promise<string>
  onMessage: (data: SocketMessage) => void
  /** Application-level keepalive frame, sent every `intervalMs` while connected. */
  ping?: {
    /** Read at every connect: some exchanges say it with the address. */
    intervalMs: number | (() => number)
    frame: () => string
  }
  /** Called after the socket opens, before subscriptions are revived/resubscribed. */
  onOpen?: () => void
  /**
   * Sign in through `session.send()` after `onOpen` on every connection.
   * Subscriptions wait for this promise. A failed login closes the socket
   * and schedules another attempt with the usual backoff.
   */
  authenticate?: () => Promise<void>
  /** Called when a connection attempt fails. */
  onConnectError?: (error: unknown) => void
  /** One round trip in milliseconds for each ping answered with `notePong()`. */
  onLatencySample?: (rttMs: number) => void
  /**
   * Reports the requested delay when the retry is scheduled. The attempt
   * starts at zero on the first retry after a stable connection.
   */
  onReconnectScheduled?: (delayMs: number, attempt: number) => void
  gracePeriodMs?: number
  baseBackoffMs?: number
  maxBackoffMs?: number
  maxBackoffExponent?: number
  /** How long a connection must stay up before the backoff counter resets. */
  stableResetMs?: number
  /**
   * Restart after this much silence in milliseconds. Use only if the
   * exchange sends heartbeats even when idle. With a ping, the default is
   * three intervals or 45 seconds, whichever is longer. Zero disables it.
   */
  livenessTimeoutMs?: number
  /** Opens the connection. */
  connect: SocketConnect
  /** Source of jitter. Defaults to Math.random. */
  random?: () => number
  /** Tells the socket when the computer wakes or the network comes back. */
  wakeSource?: WakeSource | null
}

/** Both a pool and a standalone session own the subscriptions and login. */
type Events = {
  login?: (socket: Socket) => Promise<void> | undefined
  cancel: () => void
  wanted: () => boolean
  restore: () => void
  delay: (attempt: number) => number
  onError: (e: unknown) => void
  onLatency?: SocketSessionOptions['onLatencySample']
  retry: (ms: number, n: number) => void
  silenceMs?: SocketSessionOptions['livenessTimeoutMs']
  wake?: SocketSessionOptions['wakeSource']
  grace?: SocketSessionOptions['gracePeriodMs']
  stable?: SocketSessionOptions['stableResetMs']
}
type Transport = Pick<
  SocketSessionOptions,
  'connect' | 'url' | 'onMessage' | 'ping'
>

/** Equal jitter spreads clients that lost the same endpoint at once.
 * @internal
 */
export function retryDelay(
  attempt: number,
  base = DEFAULT_BASE_BACKOFF_MS,
  maximum = DEFAULT_MAX_BACKOFF_MS,
  powers = DEFAULT_MAX_BACKOFF_EXPONENT,
  random = Math.random,
): number {
  const half = Math.min(base * 2 ** Math.min(attempt, powers), maximum) / 2
  return half + random() * half
}

export class Socket {
  #socket: SocketConnection | undefined
  ready = false
  #connecting = false
  #destroyed = false
  #attempt = 0
  #generation = 0
  since = 0
  #sent = 0
  readonly #timers: Array<ReturnType<typeof setTimeout>> = []
  #disconnect: ReturnType<typeof setTimeout> | undefined
  #retry: ReturnType<typeof setTimeout> | undefined

  readonly #source: Transport & Events
  readonly #releaseWake: (() => void) | undefined

  constructor(source: Transport & Events) {
    this.#source = source
    this.#releaseWake = this.#source.wake?.subscribe(() => {
      if (!this.#wanted()) return
      // A sleeping computer may have missed both its retry and a dropped socket.
      this.#attempt = 0
      this.#cancelTimers()
      if (this.#socket) this.reset()
      else this.#reconnect()
    })
  }

  // A socket that closed itself must not be closed a second time. Either
  // way, an old frame, login or close must never reach the next connection.
  #retire(close: boolean): void {
    const old = this.#socket
    this.#socket = undefined
    this.ready = false
    this.#generation++
    this.#sent = 0
    // Intervals and timeouts share their handles. Retire both with the socket.
    for (const timer of this.#timers) clearTimeout(timer)
    this.#timers.length = 0
    this.#source.cancel()
    if (close) old?.close()
  }

  #cancelTimers(): void {
    clearTimeout(this.#disconnect)
    this.#disconnect = undefined
    clearTimeout(this.#retry)
    this.#retry = undefined
  }

  #wanted() {
    return !this.#destroyed && this.#source.wanted()
  }

  #reconnect(): void {
    if (this.#retry !== undefined || !this.#wanted()) return
    const ms = this.#source.delay(this.#attempt)
    this.#retry = setTimeout(() => {
      this.#retry = undefined
      void this.start()
    }, ms)
    this.#source.retry(ms, this.#attempt++)
  }

  reset(close = true): void {
    if (this.#destroyed) return
    this.#retire(close)
    this.#reconnect()
  }

  #monitor(source: Transport & Events): void {
    // Before the first retry there is no backoff to reset.
    if (this.#attempt)
      this.#timers.push(
        setTimeout(() => {
          this.#attempt = 0
        }, source.stable ?? DEFAULT_STABLE_RESET_MS),
      )
    const { ping } = source
    const every = ping?.intervalMs ?? 0
    const interval = typeof every === 'function' ? every() : every
    if (ping) {
      this.#timers.push(
        setInterval(() => {
          if (!this.#socket) return
          this.#sent = monotonicNow()
          this.#socket.send(ping.frame())
        }, interval),
      )
    }
    // Silence only means a half-open connection where there is a heartbeat.
    const limit =
      source.silenceMs ??
      (ping
        ? Math.max(
            interval * LIVENESS_PING_MULTIPLIER,
            MIN_DERIVED_LIVENESS_TIMEOUT_MS,
          )
        : 0)
    if (limit <= 0) return
    this.since = Date.now()
    const check = Math.min(
      Math.max(limit / LIVENESS_CHECK_DIVISOR, MIN_LIVENESS_CHECK_MS),
      MAX_LIVENESS_CHECK_MS,
      limit,
    )
    this.#timers.push(
      setInterval(() => {
        if (this.#socket && Date.now() - this.since > limit) this.reset()
      }, check),
    )
  }

  async start(): Promise<void> {
    if (this.#socket || this.#connecting || !this.#wanted()) return
    this.#connecting = true
    // A new request can bring the next attempt forward. Its own disconnect
    // must be able to schedule another retry, even before the old timer ran.
    this.#cancelTimers()
    const id = ++this.#generation
    const source = this.#source
    try {
      const url = await source.url()
      if (id !== this.#generation) return
      const opened = await source.connect(url, {
        onMessage: (data) => {
          if (id !== this.#generation) return
          this.since = Date.now()
          source.onMessage(data)
        },
        onOpen: () => {},
        onClose: () => {
          if (id !== this.#generation) return
          this.reset(false)
        },
        onError: () => {},
      })
      if (id !== this.#generation) {
        opened.close()
        return
      }

      this.#socket = opened
      this.#monitor(source)
      const login = source.login?.(this)
      if (login) await login
      if (id !== this.#generation) return
      this.ready = true
      source.restore()
    } catch (error) {
      if (id === this.#generation) this.#retire(true)
      if (!this.#destroyed) source.onError(error)
    } finally {
      this.#connecting = false
      // A retry that fell during an outstanding connect or login could
      // not run. Rearm it now the gate is open again.
      if (!this.#socket) this.#reconnect()
    }
  }

  idle() {
    if (this.#source.wanted()) return
    this.#cancelTimers()
    this.#disconnect = setTimeout(() => {
      this.#disconnect = undefined
      if (!this.#source.wanted()) this.#retire(true)
    }, this.#source.grace ?? DEFAULT_GRACE_PERIOD_MS)
  }
  send(data: string) {
    this.#socket?.send(data)
  }
  get open() {
    return !!this.#socket
  }
  pong() {
    if (this.#sent === 0) return
    const ms = monotonicNow() - this.#sent
    this.#sent = 0
    if (ms >= 0) this.#source.onLatency?.(ms)
  }
  close() {
    if (this.#destroyed) return
    this.#destroyed = true
    this.#releaseWake?.()
    this.#cancelTimers()
    this.#retire(true)
  }
}
