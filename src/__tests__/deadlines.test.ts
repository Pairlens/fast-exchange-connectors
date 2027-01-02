// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import { expect, it, jest } from 'bun:test'
import { createAsker } from '../core/asker'
import { ExchangeError } from '../errors'
import { webRequests } from '../network'
import { pretend } from './pretend'

it.each([true, false])(
  'keeps individual deadlines across exchanges and clears completed requests with isWebPage=%s',
  async (isWebPage) => {
    const page = webRequests.isWebPage
    jest.useFakeTimers()
    webRequests.isWebPage = isWebPage
    try {
      const signals: AbortSignal[] = []
      function client(timeoutMs?: number) {
        const ask = createAsker({
          file: pretend(),
          where: { paper: false, region: null, broker: null },
          trouble: (kind, message) => new ExchangeError(kind, 'test', message),
          unreadable: () => new ExchangeError('unreadable', 'test', 'bad'),
          timeoutMs,
          network: {
            fetch: async (url, { signal }) => {
              signals.push(signal!)
              if (url.endsWith('done')) return Response.json('ok')
              if (url.endsWith('fail')) throw Error('offline')
              return new Promise<Response>((_, reject) =>
                signal!.addEventListener('abort', () =>
                  reject(Error('aborted')),
                ),
              )
            },
          },
        })
        return (to: string) =>
          ask({ to, urgent: true, read: (said) => said }).catch(
            (error: ExchangeError) => error.message,
          )
      }

      const first = client()
      const second = client()
      expect(await first('/done')).toBe('ok')
      expect(await first('/fail')).toContain('could not be reached')
      jest.advanceTimersByTime(5)
      const a = first('/a')
      const b = second('/b')
      expect(await first('/done')).toBe('ok')
      const middle = signals.pop()!
      jest.advanceTimersByTime(4_000)
      const c = second('/c')
      const short = client(50)('/custom')
      jest.advanceTimersByTime(50)
      expect(await short).toContain('did not answer in time')
      jest.advanceTimersByTime(10_949)
      expect(signals.map((s) => s.aborted)).toEqual([
        false,
        false,
        false,
        false,
        false,
        true,
      ])
      jest.advanceTimersByTime(1)
      for (const answer of await Promise.all([a, b]))
        expect(answer).toContain('did not answer in time')
      expect(signals.map((s) => s.aborted)).toEqual([
        false,
        false,
        true,
        true,
        false,
        true,
      ])
      jest.advanceTimersByTime(4_000)
      expect(await c).toContain('did not answer in time')

      // An abort handler can start another request while the timer is firing.
      let nested: Promise<unknown> | undefined
      const next = first('/next')
      signals.at(-1)!.addEventListener('abort', () => {
        nested = second('/nested')
      })
      jest.advanceTimersByTime(15_000)
      expect(await next).toContain('did not answer in time')
      expect(signals.at(-1)!.aborted).toBe(false)
      jest.advanceTimersByTime(15_000)
      expect(await nested).toContain('did not answer in time')
      expect(signals[0].aborted || signals[1].aborted || middle.aborted).toBe(
        false,
      )
    } finally {
      webRequests.isWebPage = page
      jest.useRealTimers()
    }
  },
)
