// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * A standalone connection with shared subscriptions. Each key has one state
 * and one subscription, even if several callers use it. The last release
 * unsubscribes. On reconnect the session revives each state and subscribes
 * again. The caller decodes frames and dispatches them with emit().
 */

import type { SocketEvents, SocketMessage } from '../network'
import { createSocket, retryDelay, type Socket } from './socket'
import type { SocketSessionOptions } from './socket'

export type { SocketSessionOptions } from './socket'

/** Per-key subscription passed to acquire(). */
export type SubscriptionSpec<TState> = {
  /** Client-owned state for this key (candle buffer, local book, ...). */
  state: TState
  /** Send the wire subscribe. Runs on first acquire and on every (re)open. */
  subscribe: (state: TState) => void
  /** Send the wire unsubscribe. Runs when the last callback releases the key. */
  unsubscribe: (state: TState) => void
  /** Reset per-key state before resubscribing on a fresh socket (e.g. clear a local book). */
  revive?: (state: TState) => void
}

type Entry = SubscriptionSpec<unknown> & {
  callbacks: Set<{ call: (data: unknown) => void }>
}

/**
 * A session's subscription registry also handles events from its connection.
 * The methods live on the prototype and the supplied hooks keep their receiver.
 */
class SessionEvents extends Map<string, Entry> {
  readonly #options: SocketSessionOptions
  #abandon?: () => void

  constructor(options: SocketSessionOptions) {
    super()
    this.#options = options
  }

  url() {
    return this.#options.url()
  }

  connect(url: string, events: SocketEvents) {
    return this.#options.connect(url, events)
  }

  onMessage(data: SocketMessage): void {
    this.#options.onMessage(data)
  }

  get ping() {
    return this.#options.ping
  }

  login(socket: Socket) {
    const opts = this.#options
    opts.onOpen?.()
    if (!socket.open || !opts.authenticate) return
    // A login that never answers must not block a replacement connection.
    const gone = new Promise<void>((resolve) => {
      this.#abandon = resolve
    })
    return Promise.race([opts.authenticate(), gone])
  }

  cancel(): void {
    this.#abandon?.()
    this.#abandon = undefined
  }

  wanted(): boolean {
    return this.size > 0
  }

  restore(): void {
    this.#abandon = undefined
    // A hook can release a key or acquire another one. New registrations
    // already subscribe on the open socket, even when reusing the same key.
    for (const [key, entry] of [...this]) {
      if (this.get(key) !== entry) continue
      entry.revive?.(entry.state)
      if (this.get(key) === entry) entry.subscribe(entry.state)
    }
  }

  delay(attempt: number): number {
    const opts = this.#options
    return retryDelay(
      attempt,
      opts.baseBackoffMs ?? undefined,
      opts.maxBackoffMs ?? undefined,
      opts.maxBackoffExponent ?? undefined,
      opts.random ?? undefined,
    )
  }

  onError(error: unknown): void {
    this.#options.onConnectError?.(error)
  }

  onLatency(ms: number): void {
    this.#options.onLatencySample?.(ms)
  }

  retry(ms: number, attempt: number): void {
    this.#options.onReconnectScheduled?.(ms, attempt)
  }

  get silenceMs() {
    return this.#options.livenessTimeoutMs
  }

  get wake() {
    return this.#options.wakeSource
  }

  get grace() {
    return this.#options.gracePeriodMs
  }

  get stable() {
    return this.#options.stableResetMs
  }
}

export class SocketSession {
  readonly #entries: SessionEvents
  readonly #socket: Socket

  constructor(opts: SocketSessionOptions) {
    this.#entries = new SessionEvents(opts)
    this.#socket = createSocket(this.#entries)
  }

  /** The first registration of a key supplies the state for all its listeners. */
  acquire<TState>(
    key: string,
    spec: SubscriptionSpec<TState>,
    callback: (data: unknown) => void,
  ): () => void {
    let entry = this.#entries.get(key)
    if (!entry) {
      // A caller may also supply the methods on a prototype.
      const { state, subscribe, unsubscribe, revive } =
        spec as SubscriptionSpec<unknown>
      entry = { state, subscribe, unsubscribe, revive, callbacks: new Set() }
      this.#entries.set(key, entry)
    }
    // The same function can be registered twice and released separately.
    const mine = { call: callback }
    entry.callbacks.add(mine)
    // The transport can answer inline. During login, only the restore loop
    // should put a subscription on the wire, once the socket is ready.
    if (entry.callbacks.size === 1 && (!this.isOpen || this.isReady)) {
      try {
        entry.subscribe(entry.state)
      } catch (error) {
        // No disposer can reach this callback if the hook throws. An inline
        // reply may have registered another listener while we were in it.
        entry.callbacks.delete(mine)
        if (!entry.callbacks.size && this.#entries.get(key) === entry)
          this.#entries.delete(key)
        throw error
      }
    }
    void this.#socket.start()

    return () => {
      const current = this.#entries.get(key)
      if (!current || !current.callbacks.delete(mine)) return
      if (current.callbacks.size === 0) {
        this.#entries.delete(key)
        try {
          if (!this.isOpen || this.isReady) current.unsubscribe(current.state)
        } finally {
          this.#socket.idle()
        }
      }
    }
  }

  /** State registered for `key`, or undefined if nothing is subscribed. */
  getState<TState>(key: string): TState | undefined {
    return this.#entries.get(key)?.state as TState | undefined
  }

  /** Fan a decoded payload out to every callback registered under `key`. */
  emit(key: string, payload: unknown): void {
    const entry = this.#entries.get(key)
    if (!entry) return
    for (const { call } of entry.callbacks) call(payload)
  }

  /** Sends a frame if the socket is open. */
  send(data: string): void {
    this.#socket.send(data)
  }

  get isOpen(): boolean {
    return this.#socket.open
  }

  /** Open, signed in where that is needed, and taking subscriptions. */
  get isReady(): boolean {
    return this.#socket.ready
  }

  /** When the last frame came in, on this connection or the one before. */
  get heardAt(): number {
    return this.#socket.since
  }

  /** Call this only for the reply to a ping. Other frames do not measure latency. */
  notePong(): void {
    this.#socket.pong()
  }

  /** Closes the connection and retries with backoff while any subscriptions remain. */
  restart(): void {
    this.#socket.reset()
  }

  destroy(): void {
    this.#socket.close()
    this.#entries.clear()
  }
}
