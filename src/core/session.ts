// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * A standalone connection with shared subscriptions. Each key has one state
 * and one subscription, even if several callers use it. The last release
 * unsubscribes. On reconnect the session revives each state and subscribes
 * again. The caller decodes frames and dispatches them with emit().
 */

import { createSocket } from './socket'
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

export class SocketSession {
  readonly #entries = new Map<string, Entry>()
  readonly #socket: ReturnType<typeof createSocket>

  constructor(opts: SocketSessionOptions) {
    this.#socket = createSocket(
      opts,
      () => this.#entries.size > 0,
      () => {
        for (const entry of this.#entries.values()) {
          entry.revive?.(entry.state)
          entry.subscribe(entry.state)
        }
      },
    )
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
    if (entry.callbacks.size === 1 && (!this.isOpen || this.isReady))
      entry.subscribe(entry.state)
    void this.#socket.ensure()

    return () => {
      const current = this.#entries.get(key)
      if (!current || !current.callbacks.delete(mine)) return
      if (current.callbacks.size === 0) {
        this.#entries.delete(key)
        if (!this.isOpen || this.isReady) current.unsubscribe(current.state)
        this.#socket.idle()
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
    return this.#socket.isOpen
  }

  /** Open, signed in where that is needed, and taking subscriptions. */
  get isReady(): boolean {
    return this.#socket.isReady
  }

  /** When the last frame came in, on this connection or the one before. */
  get heardAt(): number {
    return this.#socket.heardAt
  }

  /** Call this only for the reply to a ping. Other frames do not measure latency. */
  notePong(): void {
    this.#socket.notePong()
  }

  /** Closes the connection and retries with backoff while any subscriptions remain. */
  restart(): void {
    this.#socket.restart()
  }

  destroy(): void {
    this.#socket.destroy()
    this.#entries.clear()
  }
}
