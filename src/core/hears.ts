// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import { isTemporary } from '../errors'
import type { ExchangeError } from '../errors'
import type { HearState, StreamState } from './watch'

/**
 * Hands news to a function that is somebody else's.
 *
 * What it throws is their mistake and stays theirs: it comes out where any
 * uncaught error does, a moment later. It must not keep the next one from
 * hearing the news, and it must not stop a book half way through a change.
 */
export function tell<T extends Array<unknown>>(
  hear: ((...news: T) => void) | undefined,
  ...news: T
): void {
  try {
    hear?.(...news)
  } catch (error) {
    queueMicrotask(() => {
      throw error
    })
  }
}

/**
 * For a watch that has to find something first. It is told that it is starting
 * once, and not again by what it finds.
 */
export function starting(onState: HearState | undefined): HearState {
  let isSaid = false
  const say = (state: StreamState): void => {
    if (state.is === 'starting' && isSaid) return
    isSaid = true
    tell(onState, state)
  }
  return say
}

/** How a watch stands when it could not find what it needs first. */
export const turnOf = (error: ExchangeError, retryInMs: number): StreamState =>
  isTemporary(error)
    ? { is: 'waiting', retryInMs, error, since: 0 }
    : { is: 'refused', error }

/**
 * What a watch cannot say to anybody. One that will never bring anything is not
 * something to keep quiet about, so without `onState` it goes to `onError`, and
 * without that one to the console.
 */
export const orComplain = (
  onState: HearState | undefined,
  onError: ((error: ExchangeError) => void) | undefined,
): HearState =>
  onState ??
  ((state) => {
    if (state.is !== 'refused') return
    if (onError) tell(onError, state.error)
    else console.error(state.error)
  })
