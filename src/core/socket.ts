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
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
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

export function createSocket(
  opts: SocketSessionOptions,
  wanted: () => boolean,
  restore: () => void,
) {
  let socket: SocketConnection | undefined
  let ready = false
  let connecting = false
  let destroyed = false
  let attempt = 0
  let generation = 0
  let lastInbound = 0
  let sent = 0
  let pingTimer: ReturnType<typeof setInterval> | undefined
  let watch: ReturnType<typeof setInterval> | undefined
  let stable: ReturnType<typeof setTimeout> | undefined
  let disconnect: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let abandon: (() => void) | undefined

  // A socket that closed itself must not be closed a second time. Either
  // way, an old frame, login or close must never reach the next connection.
  function retire(close: boolean): void {
    const old = socket
    socket = undefined
    ready = false
    generation++
    sent = 0
    clearInterval(pingTimer)
    clearInterval(watch)
    clearTimeout(stable)
    pingTimer = watch = stable = undefined
    abandon?.()
    if (close) old?.close()
  }

  function cancelRetry(): void {
    clearTimeout(retry)
    retry = undefined
  }

  function reconnect(): void {
    if (destroyed || retry !== undefined || !wanted()) return
    const base = opts.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS
    const exponent = Math.min(
      attempt,
      opts.maxBackoffExponent ?? DEFAULT_MAX_BACKOFF_EXPONENT,
    )
    const cap = Math.min(
      base * 2 ** exponent,
      opts.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS,
    )
    // Equal jitter spreads clients that lost the same endpoint at once.
    const ms = cap / 2 + (opts.random ?? Math.random)() * (cap / 2)
    retry = setTimeout(() => {
      retry = undefined
      void ensure()
    }, ms)
    const tried = attempt++
    opts.onReconnectScheduled?.(ms, tried)
  }

  function restart(): void {
    if (destroyed) return
    retire(true)
    reconnect()
  }

  const releaseWake = opts.wakeSource?.subscribe(() => {
    if (destroyed || !wanted()) return
    // A sleeping computer may have missed both its retry and a dropped socket.
    attempt = 0
    cancelRetry()
    if (socket) restart()
    else reconnect()
  })

  function monitor(): void {
    stable = setTimeout(() => {
      attempt = 0
    }, opts.stableResetMs ?? DEFAULT_STABLE_RESET_MS)
    const { ping } = opts
    const every = ping?.intervalMs
    const interval = typeof every === 'function' ? every() : (every ?? 0)
    if (ping) {
      pingTimer = setInterval(() => {
        if (!socket) return
        sent = monotonicNow()
        socket.send(ping.frame())
      }, interval)
    }
    // Silence only means a half-open connection where there is a heartbeat.
    const limit =
      opts.livenessTimeoutMs ??
      (ping
        ? Math.max(
            interval * LIVENESS_PING_MULTIPLIER,
            MIN_DERIVED_LIVENESS_TIMEOUT_MS,
          )
        : 0)
    if (limit <= 0) return
    lastInbound = Date.now()
    const check = Math.min(
      Math.max(limit / LIVENESS_CHECK_DIVISOR, MIN_LIVENESS_CHECK_MS),
      MAX_LIVENESS_CHECK_MS,
      limit,
    )
    watch = setInterval(() => {
      if (socket && Date.now() - lastInbound > limit) restart()
    }, check)
  }

  async function ensure(): Promise<void> {
    if (socket || connecting || destroyed || !wanted()) return
    connecting = true
    // A new request can bring the next attempt forward. Its own disconnect
    // must be able to schedule another retry, even before the old timer ran.
    cancelRetry()
    clearTimeout(disconnect)
    disconnect = undefined
    const id = ++generation
    try {
      const url = await opts.url()
      if (id !== generation) return
      const opened = await opts.connect(url, {
        onMessage(data) {
          if (id !== generation) return
          lastInbound = Date.now()
          opts.onMessage(data)
        },
        onOpen: () => {},
        onClose() {
          if (id !== generation) return
          retire(false)
          reconnect()
        },
        onError: () => {},
      })
      if (id !== generation) {
        opened.close()
        return
      }

      socket = opened
      monitor()
      opts.onOpen?.()
      if (id !== generation) return
      if (opts.authenticate) {
        // A restart while a login is pending must free the connect gate
        // immediately, even when the exchange never answers that login.
        const gone = new Promise<void>((resolve) => {
          abandon = resolve
        })
        try {
          await Promise.race([opts.authenticate(), gone])
        } finally {
          abandon = undefined
        }
        if (id !== generation) return
      }
      ready = true
      restore()
    } catch (error) {
      if (id === generation) retire(true)
      if (!destroyed) opts.onConnectError?.(error)
    } finally {
      connecting = false
      // A retry that fell during an outstanding connect or login could
      // not run. Rearm it now the gate is open again.
      if (!socket) reconnect()
    }
  }

  return {
    ensure,
    idle() {
      if (wanted()) return
      cancelRetry()
      clearTimeout(disconnect)
      disconnect = setTimeout(() => {
        disconnect = undefined
        if (!wanted()) retire(true)
      }, opts.gracePeriodMs ?? DEFAULT_GRACE_PERIOD_MS)
    },
    restart,
    send(data: string) {
      socket?.send(data)
    },
    get isOpen() {
      return !!socket
    },
    get isReady() {
      return ready
    },
    get heardAt() {
      return lastInbound
    },
    notePong() {
      if (sent === 0) return
      const ms = monotonicNow() - sent
      sent = 0
      if (ms >= 0) opts.onLatencySample?.(ms)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      releaseWake?.()
      clearTimeout(disconnect)
      cancelRetry()
      retire(true)
    },
  }
}
