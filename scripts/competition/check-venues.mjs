// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const scorer = join(import.meta.dirname, 'venues', 'score.mjs')
const clients = ['pairlens', 'ccxt', 'ygcc']
const jobs = ['market', 'limit', 'cancel']

function sample(venue, run) {
  const rows = [
    'venue,run,job,client,round,position,index,dispatch_us,done_us,block_cpu_us',
  ]
  for (const [j, job] of jobs.entries()) {
    for (let r = 0; r < 12; r++) {
      for (let p = 0; p < 3; p++) {
        const c = (r + run + p) % 3
        const base = (venue === 'okx' ? 100 : 0) + j * 10 + c + run
        const prefix = [venue, run, job, clients[c], r, p].join(',')
        for (let i = 0; i < 200; i++) {
          const time = base + r * 200 + i + 1
          const cpu = i === 0 ? 200 * (base + r + 1) : ''
          rows.push(
            [prefix, i, time + '.000', 2 * time + '.000', cpu].join(','),
          )
        }
      }
    }
  }
  return rows.join('\n') + '\n'
}

test('Venue scoring keeps each operation, client and launch separate', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'venue-scoring-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = []
  for (const venue of ['bybit', 'okx']) {
    for (let run = 0; run < 3; run++) {
      const file = join(dir, venue + run + '.csv')
      writeFileSync(file, sample(venue, run))
      files.push(file)
    }
  }
  const score = (paths) =>
    spawnSync(process.execPath, [scorer, ...paths], { encoding: 'utf8' })
  const result = score(files.toReversed())
  assert.equal(result.status, 0, result.stderr)
  const rows = result.stdout.trim().split('\n').slice(1)
  assert.equal(rows.length, 72)
  const seen = new Set()
  for (const row of rows) {
    const [venue, job, client, run, ...values] = row.split(',')
    seen.add([venue, job, client, run].join('/'))
    const base =
      (venue === 'okx' ? 100 : 0) +
      jobs.indexOf(job) * 10 +
      clients.indexOf(client) +
      (run === 'median' ? 1 : Number(run))
    const times = [1200.5, 2280, 2376].map((v) => v + base)
    assert.deepEqual(values.map(Number), [
      ...times,
      ...times.map((v) => v * 2),
      base + 6.5,
    ])
  }
  assert.equal(seen.size, 72)
  assert.notEqual(score(files.slice(1)).status, 0)
  assert.notEqual(score([...files.slice(1), files[1]]).status, 0)
  const original = readFileSync(files[0], 'utf8')
  for (const invalid of [
    original.replace('pairlens', 'ygcc'),
    original.replace(',1.000,2.000,', ',3.000,2.000,'),
    original.replace(',200\n', ',0\n'),
    original.slice(0, -100),
  ]) {
    writeFileSync(files[0], invalid)
    assert.notEqual(score(files).status, 0)
  }
})

function pairedSample(venue, run, ids, miss) {
  const names = ['pairlens', 'control', 'ccxt', 'ygcc']
  const rows = [
    'venue,run,job,client,round,position,index,dispatch_us,done_us,block_cpu_us,ids',
  ]
  for (const job of jobs) {
    for (let round = 0; round < 12; round++) {
      for (let pos = 0; pos < 4; pos++) {
        const name = names[(run + round + pos) % 4]
        const t = name === 'pairlens' ? 9 : 10
        const base = [venue, run, job, name, round, pos].join(',')
        const changed = job === 'market' && name === 'pairlens'
        const cpu = changed && miss === 'cpu' ? 2001 : 2000
        for (let i = 0; i < 200; i++) {
          const done = changed && miss === 'tail' && i >= 197 ? 9.001 : t
          rows.push(
            [
              base,
              i,
              t.toFixed(3),
              done.toFixed(3),
              i === 0 ? cpu : '',
              ids,
            ].join(','),
          )
        }
      }
    }
  }
  return rows.join('\n') + '\n'
}

test('Both ID patterns must pass the exact latency boundary and OKX CPU check', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'venue-targets-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const targets = join(import.meta.dirname, 'venues', 'targets.mjs')
  const score = () =>
    spawnSync(process.execPath, [targets, dir], { encoding: 'utf8' })
  function write(ids, venue, miss) {
    for (let run = 0; run < 4; run++) {
      writeFileSync(
        join(dir, ids, venue + '-' + run + '.csv'),
        pairedSample(venue, run, ids, miss),
      )
    }
  }
  for (const ids of ['mixed', 'ordered']) {
    mkdirSync(join(dir, ids))
    for (const venue of ['okx', 'bybit']) write(ids, venue)
  }
  const exact = score()
  assert.equal(exact.status, 0, exact.stderr)
  assert.equal(exact.stdout.trim().split('\n').length, 85)
  write('mixed', 'okx', 'tail')
  const slow = score()
  assert.equal(slow.status, 1)
  assert.match(slow.stderr, /mixed IDs.*35\/36/)
  assert.match(slow.stdout, /mixed,okx,market,done_p99,.*false/)
  write('mixed', 'okx', 'cpu')
  const cpu = score()
  assert.equal(cpu.status, 1)
  assert.match(cpu.stderr, /mixed IDs.*36\/36.*10.005/)
  const path = join(dir, 'mixed', 'okx-0.csv')
  writeFileSync(
    path,
    readFileSync(path, 'utf8').replace(',mixed\n', ',ordered\n'),
  )
  const invalid = score()
  assert.notEqual(invalid.status, 0)
  assert.equal(invalid.stdout, '')
})
