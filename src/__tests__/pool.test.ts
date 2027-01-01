// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it } from 'bun:test'
import { createPool, sayOn } from '../core/pool'
import { FakeNet, plainSocket, until, wait } from './pretend'
import type { PoolOptions, TopicPool } from '../core/pool'

let active: TopicPool | undefined
afterEach(() => active?.close())

function start(options: Partial<PoolOptions> = {}) {
  const net = new FakeNet()
  const pool = createPool({
    exchange: 'test',
    network: net.network,
    rule: { ...plainSocket, room: 1 },
    address: async () => ({ url: 'wss://pretend.test' }),
    ...options,
  })
  active = pool
  return { net, pool }
}

const request = (number: number) => String(number)
const listener = () => ({ hear() {}, line() {} })

describe('requests over a shared socket', () => {
  it('only accepts an answer or a disconnect on the connection that took the request', async () => {
    const { net, pool } = start()
    for (const name of ['A', 'B']) pool.listen({ name, ask: name }, listener())
    await until(
      () =>
        net.sockets.length === 2 &&
        net.sockets.every((socket) => socket.sent.length),
    )
    const [first, second] = net.sockets
    const reply = sayOn(pool, request, 2000)
    const answers = Number(first.sent.at(-1))
    expect(answers).toBeGreaterThan(0)
    second.says({ answers, said: 'wrong' })
    second.drops()
    await Promise.resolve()
    first.says({ answers, said: 'right' })
    expect(await reply).toBe('right')
  })

  it('does not send a lost request twice or fail one placed after the disconnect', async () => {
    const { net, pool } = start()
    const first = sayOn(pool, request, 3000).catch((error) => error)
    await until(() => net.sockets[0]?.sent.length === 1)
    const old = net.socket
    old.drops()
    const fresh = sayOn(pool, request, 3000).catch((error) => error)
    expect(await first).toMatchObject({ kind: 'network', unsent: false })
    await until(() => net.sockets[1]?.sent.length === 1)
    expect(net.socket.sent).toHaveLength(1)
    expect(net.socket.sent[0]).not.toBe(old.sent[0])
    const answers = Number(net.socket.sent[0])
    old.says({ answers, said: 'stale' })
    net.socket.says({ answers, said: 'new' })
    expect(await fresh).toBe('new')
    // Dropping again before the first retry was due still reports the loss.
    const next = sayOn(pool, request, 3000).catch((error) => error)
    net.socket.drops()
    await wait(0)
    expect(
      await Promise.race([next, Promise.resolve('still waiting')]),
    ).toMatchObject({ kind: 'network', unsent: false })
  })

  it('registers a request before a transport can answer it inline', async () => {
    const sent: string[] = []
    const { pool } = start({
      network: {
        ...new FakeNet().network,
        connect: async (_, events) => ({
          send(text) {
            sent.push(text)
            events.onMessage(
              JSON.stringify({ answers: Number(text), said: text }),
            )
          },
          close() {},
        }),
      },
    })
    expect(await sayOn(pool, request, 2000)).toBe(sent[0])
    expect(await sayOn(pool, request, 2000)).toBe(sent[1])
    expect(sent).toHaveLength(2)
  })

  it('keeps unsent requests separate if the first send drops the socket inline', async () => {
    const sent: string[] = []
    const { pool } = start({
      network: {
        ...new FakeNet().network,
        connect: async (_, events) => ({
          send(text) {
            sent.push(text)
            events.onClose?.(1006, 'lost')
          },
          close() {},
        }),
      },
    })
    const first = sayOn(pool, request, 2000).catch((error) => error)
    const second = sayOn(pool, request, 2000).catch((error) => error)
    expect(await first).toMatchObject({ kind: 'network', unsent: false })
    expect(await second).toMatchObject({ kind: 'network', unsent: true })
    expect(sent).toHaveLength(1)
  })

  it('keeps a welcome that arrived before the connection promise resolved', async () => {
    const { pool } = start({
      rule: { ...plainSocket, waits: true },
      network: {
        ...new FakeNet().network,
        connect: async (_, events) => {
          events.onMessage('ready')
          return {
            send(text) {
              events.onMessage(
                JSON.stringify({ answers: Number(text), said: 'ok' }),
              )
            },
            close() {},
          }
        },
      },
    })
    expect(await sayOn(pool, request, 300)).toBe('ok')
  })

  it('never counts an early welcome as an answer to a later login', async () => {
    const sent: string[] = []
    let ready = () => {}
    const { pool } = start({
      rule: { ...plainSocket, waits: true },
      signIn: () => 'login',
      network: {
        ...new FakeNet().network,
        connect: async (_, events) => {
          ready = () => events.onMessage('ready')
          ready()
          return {
            send(text) {
              sent.push(text)
              if (text !== 'login')
                events.onMessage(
                  JSON.stringify({ answers: Number(text), said: 'ok' }),
                )
            },
            close() {},
          }
        },
      },
    })
    const reply = sayOn(pool, request, 2000)
    await until(() => sent.length > 0)
    expect(sent).toEqual(['login'])
    ready()
    expect(await reply).toBe('ok')
  })

  it('cannot be answered before login or after its timeout', async () => {
    const { net, pool } = start({ signIn: () => 'login' })
    const prompt = sayOn(pool, request, 40).catch((error) => error)
    await until(() => net.sockets[0]?.sent.length === 1)
    net.socket.says({ answers: 1001, said: 'early' })
    expect(await prompt).toMatchObject({ kind: 'network', unsent: true })
    const after = sayOn(pool, request, 2000)
    net.socket.says('ready')
    await until(() => net.socket.sent.length > 1)
    expect(net.socket.sent).toEqual(['login', '1002'])
    net.socket.says(
      { answers: 1001, said: 'late' },
      { answers: 1002, said: 'mine' },
    )
    expect(await after).toBe('mine')
  })

  it('distinguishes preparation failure from a transport that threw during a send', async () => {
    const { pool } = start({
      network: {
        ...new FakeNet().network,
        connect: async () => ({
          send() {
            throw Error('private data')
          },
          close() {},
        }),
      },
    })
    const build = await sayOn(
      pool,
      () => {
        throw Error('private data')
      },
      2000,
    ).catch((error) => error)
    expect(build).toMatchObject({ unsent: true })
    expect(String(build)).not.toContain('private data')
    const send = await sayOn(pool, request, 2000).catch((error) => error)
    expect(send).toMatchObject({ kind: 'network', unsent: false })
    expect(String(send)).not.toContain('private data')
  })
})
