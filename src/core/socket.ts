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

export function createSocket(source: Transport & Events) {
  let socket: SocketConnection | undefined
  let connecting = false
  let destroyed = false
  let attempt = 0
  let generation = 0
  let sent = 0
  const timers: Array<ReturnType<typeof setTimeout>> = []
  let disconnect: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined

  const control = {
    start,
    reset,
    idle,
    send,
    close,
    pong,
    ready: false,
    since: 0,
    get open() {
      return !!socket
    },
  }
  const releaseWake = source.wake?.subscribe(() => {
    if (!wanted()) return
    // A sleeping computer may have missed both its retry and a dropped socket.
    attempt = 0
    cancelTimers()
    if (socket) reset()
    else reconnect()
  })

  // A socket that closed itself must not be closed a second time. Either
  // way, an old frame, login or close must never reach the next connection.
  function retire(close: boolean): void {
    const old = socket
    socket = undefined
    control.ready = false
    generation++
    sent = 0
    // Intervals and timeouts share their handles. Retire both with the socket.
    for (const timer of timers) clearTimeout(timer)
    timers.length = 0
    source.cancel()
    if (close) old?.close()
  }

  function cancelTimers(): void {
    clearTimeout(disconnect)
    disconnect = undefined
    clearTimeout(retry)
    retry = undefined
  }

  function wanted() {
    return !destroyed && source.wanted()
  }

  function reconnect(): void {
    if (retry !== undefined || !wanted()) return
    const ms = source.delay(attempt)
    retry = setTimeout(() => {
      retry = undefined
      void start()
    }, ms)
    source.retry(ms, attempt++)
  }

  function reset(close = true): void {
    if (destroyed) return
    retire(close)
    reconnect()
  }

  function monitor(): void {
    // Before the first retry there is no backoff to reset.
    if (attempt)
      timers.push(
        setTimeout(() => {
          attempt = 0
        }, source.stable ?? DEFAULT_STABLE_RESET_MS),
      )
    const { ping } = source
    const every = ping?.intervalMs ?? 0
    const interval = typeof every === 'function' ? every() : every
    if (ping) {
      timers.push(
        setInterval(() => {
          if (!socket) return
          sent = monotonicNow()
          socket.send(ping.frame())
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
    control.since = Date.now()
    const check = Math.min(
      Math.max(limit / LIVENESS_CHECK_DIVISOR, MIN_LIVENESS_CHECK_MS),
      MAX_LIVENESS_CHECK_MS,
      limit,
    )
    timers.push(
      setInterval(() => {
        if (socket && Date.now() - control.since > limit) reset()
      }, check),
    )
  }

  async function start(): Promise<void> {
    if (socket || connecting || !wanted()) return
    connecting = true
    // A new request can bring the next attempt forward. Its own disconnect
    // must be able to schedule another retry, even before the old timer ran.
    cancelTimers()
    const id = ++generation
    try {
      const url = await source.url()
      if (id !== generation) return
      const opened = await source.connect(url, {
        onMessage: (data) => {
          if (id !== generation) return
          control.since = Date.now()
          source.onMessage(data)
        },
        onOpen: () => {},
        onClose: () => {
          if (id !== generation) return
          reset(false)
        },
        onError: () => {},
      })
      if (id !== generation) {
        opened.close()
        return
      }

      socket = opened
      monitor()
      const login = source.login?.(control)
      if (login) await login
      if (id !== generation) return
      control.ready = true
      source.restore()
    } catch (error) {
      if (id === generation) retire(true)
      if (!destroyed) source.onError(error)
    } finally {
      connecting = false
      // A retry that fell during an outstanding connect or login could
      // not run. Rearm it now the gate is open again.
      if (!socket) reconnect()
    }
  }

  function idle() {
    if (source.wanted()) return
    cancelTimers()
    disconnect = setTimeout(() => {
      disconnect = undefined
      if (!source.wanted()) retire(true)
    }, source.grace ?? DEFAULT_GRACE_PERIOD_MS)
  }
  function send(data: string) {
    socket?.send(data)
  }
  function pong() {
    if (sent === 0) return
    const ms = monotonicNow() - sent
    sent = 0
    if (ms >= 0) source.onLatency?.(ms)
  }
  function close() {
    if (destroyed) return
    destroyed = true
    releaseWake?.()
    cancelTimers()
    retire(true)
  }
  return control
}

export type Socket = ReturnType<typeof createSocket>
