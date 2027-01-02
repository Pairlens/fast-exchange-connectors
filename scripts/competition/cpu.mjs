// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cpuPanel } from './order-panel.mjs'

const specialists = [
  'main',
  'candidate',
  'binance-native',
  'binance-numeric',
  'spot-native',
  'spot-numeric',
]
const tasks = [
  'ticker',
  'book',
  'candles',
  'trades',
  'market',
  'limit',
  'cancel',
]
const jobs = {
  rest: ['okx', 'binance'].flatMap((venue) =>
    tasks.map((task) => [venue, task]),
  ),
  stream: [['okx', 'stream']],
  'binance-clients': ['ticker', 'book57', 'book2000', 'candles300'].map(
    (task) => ['binance-sdk', task],
  ),
}

function median(values) {
  values.sort((a, b) => a - b)
  const mid = values.length / 2
  return (values[mid - 1] + values[mid]) / 2
}

function compare(operation, times, rivals) {
  const bestClient = rivals.reduce((a, b) => (times[b] < times[a] ? b : a))
  const bestUs = times[bestClient]
  const branchUs = times.branch
  return {
    operation,
    branchUs,
    bestUs,
    bestClient,
    pass: branchUs < bestUs,
    times,
  }
}

export function summarizeCpu(out, quick = false) {
  const rows = []
  const native = []
  const duration = {
    rest: quick ? 3000 : 100000,
    stream: quick ? 5000 : 300000,
    'binance-clients': quick ? 2000 : 60000,
  }
  for (const [name, operations] of Object.entries(jobs)) {
    const file = name + '.csv'
    const sdk = name === 'binance-clients'
    const stream = name === 'stream'
    const rounds = quick ? 2 : stream ? 18 : 12
    const lines = readFileSync(join(out, file), 'utf8').split(/\r?\n/)
    if (lines.at(-1) === '') lines.pop()
    assert.equal(
      lines[0],
      sdk
        ? 'job,client,round,position,calls,cpu_us_per_call,wall_us_per_call'
        : 'venue,task,round,position,library,calls,cpu_us,wall_us',
      file,
    )
    let index = 1
    for (const [venue, task] of operations) {
      const { labels, order } = cpuPanel(venue, task)
      const clients = sdk ? specialists : labels
      const samples = Object.fromEntries(clients.map((client) => [client, []]))
      const batch = sdk ? 8 : stream ? 1 : task === 'book' ? 4 : 32
      for (let r = 0; r < rounds; r++) {
        for (let p = 0; p < clients.length; p++) {
          const client = sdk
            ? specialists[(r + p) % specialists.length]
            : clients[order[r % order.length][p]]
          const prefix = sdk
            ? [task, client, r + 1, p + 1]
            : [venue, task, r + 1, p + 1, client]
          assert.ok(index < lines.length, file + ' is incomplete')
          const fields = lines[index++].split(',')
          const where = file + ' line ' + index
          const [calls, cpu, wall] = fields.splice(-3).map(Number)
          assert.deepEqual(fields, prefix.map(String), where)
          assert.ok(Number.isSafeInteger(calls) && calls > 0, where)
          assert.equal(calls % batch, 0, where)
          assert.ok(Number.isFinite(wall) && wall > 0, where)
          // Only the specialist file already reports microseconds per call.
          const elapsed = sdk ? Math.round(cpu * calls) : cpu
          assert.ok(
            Number.isSafeInteger(elapsed) && elapsed >= duration[name],
            where,
          )
          samples[client].push(sdk ? cpu : cpu / calls)
        }
      }
      const operation = venue + '/' + task
      const times = Object.fromEntries(
        clients.map((client) => [
          client === 'candidate' ? 'branch' : client,
          median(samples[client]),
        ]),
      )
      // The SDKs also return raw strings. Keep that cost visible separately
      // from the comparison with the same numeric result as our public API.
      if (sdk) {
        rows.push(
          compare(operation, times, ['binance-numeric', 'spot-numeric']),
        )
        native.push(
          compare(operation, times, ['binance-native', 'spot-native']),
        )
      } else rows.push(compare(operation, times, clients.slice(2)))
    }
    assert.equal(index, lines.length, file)
  }
  return { pass: rows.every((row) => row.pass), rows, native }
}
