// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { summarizeCpu } from './cpu.mjs'

function fixture(t, quick) {
  const out = mkdtempSync(join(tmpdir(), 'benchmark-cpu-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const save = (name, lines) =>
    writeFileSync(join(out, name + '.csv'), lines.join('\n') + '\n')
  const header = 'venue,task,round,position,library,calls,cpu_us,wall_us'
  const rest = [header]
  const stream = [header]
  for (const venue of ['okx', 'binance']) {
    for (const task of [
      'ticker',
      'book',
      'candles',
      'trades',
      'market',
      'limit',
      'cancel',
      'stream',
    ]) {
      if (venue === 'binance' && task === 'stream') continue
      const lines = task === 'stream' ? stream : rest
      const rounds = quick ? 2 : lines === stream ? 18 : 12
      for (let r = 0; r < rounds; r++) {
        const orders =
          venue === 'binance' && ['market', 'limit', 'cancel'].includes(task)
        const order = orders
          ? ['abdc', 'bcad', 'cdba', 'dacb'][r % 4]
          : ['abc', 'bca', 'cab', 'cba', 'acb', 'bac'][r % 6]
        for (const [p, code] of [...order].entries()) {
          const client = { a: 'main', b: 'branch', c: 'ccxt', d: 'ygcc' }[code]
          const calls = r % 2 ? 160000 : 320000
          const time = { main: 2, branch: r % 2 ? 11 : 9, ccxt: 12, ygcc: 13 }[
            client
          ]
          lines.push(
            [
              venue,
              task,
              r + 1,
              p + 1,
              client,
              calls,
              calls * time,
              calls * time,
            ].join(','),
          )
        }
      }
    }
  }
  save('rest', rest)
  save('stream', stream)
  const sdk = [
    'job,client,round,position,calls,cpu_us_per_call,wall_us_per_call',
  ]
  const clients = Object.entries({
    main: 2,
    candidate: 10,
    'binance-native': 5,
    'binance-numeric': 13,
    'spot-native': 8,
    'spot-numeric': 12,
  })
  for (const job of ['ticker', 'book57', 'book2000', 'candles300']) {
    const order = [...clients]
    for (let r = 0; r < (quick ? 2 : 12); r++) {
      for (const [i, [client, cpu]] of order.entries())
        sdk.push([job, client, r + 1, i + 1, 32000, cpu, cpu].join(','))
      order.push(order.shift())
    }
  }
  save('binance-clients', sdk)
  return out
}

test('Compare per-call medians against numeric rivals and report native results separately', (t) => {
  const out = fixture(t, false)
  const { pass, rows, native } = summarizeCpu(out)
  assert.ok(pass)
  assert.equal(rows.length, 19)
  assert.equal(native.length, 4)
  for (const row of rows) {
    assert.equal(row.branchUs, 10)
    assert.equal(row.times.main, 2)
    assert.equal(row.bestUs, 12)
  }
  assert.ok(
    native.every((row) => row.bestClient === 'binance-native' && !row.pass),
  )
  const path = join(out, 'binance-clients.csv')
  const lines = readFileSync(path, 'utf8').trim().split('\n')
  for (const value of [10, 9.9999]) {
    writeFileSync(
      path,
      lines
        .map((line) =>
          line.startsWith('book2000,spot-numeric,')
            ? line.split(',').with(-2, value).join(',')
            : line,
        )
        .join('\n'),
    )
    const result = summarizeCpu(out)
    assert.equal(result.pass, false)
    const misses = result.rows.filter((row) => !row.pass)
    assert.equal(misses.length, 1)
    assert.equal(misses[0].bestClient, 'spot-numeric')
    assert.equal(misses[0].bestUs, value)
  }
})

test('Reject incomplete schedules, incorrect rotations and invalid measurements', (t) => {
  const out = fixture(t, true)
  assert.ok(summarizeCpu(out, true).pass)
  assert.throws(() => summarizeCpu(out))
  for (const file of ['rest.csv', 'stream.csv', 'binance-clients.csv']) {
    const path = join(out, file)
    const lines = readFileSync(path, 'utf8').trim().split('\n')
    const first = lines[1].split(',')
    for (const invalid of [
      lines.slice(1),
      lines.slice(0, -1),
      lines.with(1, lines[2]),
      lines.with(1, first.with(-3, '0').join(',')),
      lines.with(1, first.with(-2, '0.001').join(',')),
      lines.with(1, first.with(-2, 'NaN').join(',')),
      lines.with(1, first.with(-1, '-1').join(',')),
    ]) {
      writeFileSync(path, invalid.join('\n'))
      assert.throws(() => summarizeCpu(out, true))
    }
    writeFileSync(path, lines.join('\n'))
  }
})

test('YGCC can decide Binance order CPU results without changing the 19 workloads', (t) => {
  const out = fixture(t, false)
  const path = join(out, 'rest.csv')
  const lines = readFileSync(path, 'utf8').trim().split('\n')
  const samples = lines.map((row) => {
    const fields = row.split(',')
    if (fields[4] === 'ygcc') fields[6] = String(10 * Number(fields[5]))
    return fields.join(',')
  })
  writeFileSync(path, samples.join('\n'))
  const { rows, pass } = summarizeCpu(out)
  assert.equal(pass, false)
  assert.equal(rows.length, 19)
  const missed = rows.filter((row) => !row.pass)
  assert.deepEqual(
    missed.map((row) => row.operation),
    ['binance/market', 'binance/limit', 'binance/cancel'],
  )
  assert.ok(missed.every((row) => row.bestClient === 'ygcc'))
  writeFileSync(
    path,
    samples.filter((row) => !row.includes(',ygcc,')).join('\n'),
  )
  assert.throws(() => summarizeCpu(out))
})
