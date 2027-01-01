// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Each measurement gets a fresh Node process, including its own module cache.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const clients = [
  'branch',
  'ccxt',
  'sdk',
  'sdk-node-hmac',
  'official',
  'api-node',
]

function bytes(snapshot) {
  const { heapUsed, arrayBuffers } = snapshot
  assert.ok(Number.isSafeInteger(heapUsed) && heapUsed > 0)
  assert.ok(Number.isSafeInteger(arrayBuffers) && arrayBuffers >= 0)
  // Node also includes ArrayBuffers in external. Count them only once.
  return heapUsed + arrayBuffers
}

function median(values) {
  return values.sort((a, b) => a - b)[(values.length - 1) / 2]
}

function* schedule(quick) {
  // The SDK supplies a prefix that every other client must match in length.
  const first = clients.indexOf('sdk')
  for (let r = 0; r < (quick ? 1 : 5); r++) {
    for (let p = 0; p < clients.length; p++) {
      yield { client: clients[(first + r + p) % clients.length], round: r + 1 }
    }
  }
}

export function summarizeMemory(samples, quick = false) {
  let index = 0
  for (const { client, round } of schedule(quick)) {
    const sample = samples[index++]
    assert.ok(sample, 'Missing memory sample')
    assert.equal(sample.client, client)
    assert.equal(sample.round, round)
    assert.equal(sample.calls, quick ? 9 : 9000)
    assert.ok(
      Number.isSafeInteger(sample.prefixLength) && sample.prefixLength >= 0,
    )
    assert.equal(sample.prefixLength, samples[0].prefixLength)
    assert.ok(
      Number.isSafeInteger(sample.peakRssBytes) && sample.peakRssBytes > 0,
    )
    assert.ok(
      bytes(sample.after) > bytes(sample.before),
      'Invalid retained memory',
    )
  }
  assert.equal(samples.length, index)
  const rows = clients.map((client) => {
    const runs = samples.filter((s) => s.client === client)
    return {
      client,
      retainedBytes: median(runs.map((s) => bytes(s.after) - bytes(s.before))),
      peakRssBytes: median(runs.map((s) => s.peakRssBytes)),
    }
  })
  const [ours, ...rivals] = rows
  const retainedPass = rivals.every(
    (rival) => ours.retainedBytes < rival.retainedBytes,
  )
  const peakPass = rivals.every(
    (rival) => ours.peakRssBytes < rival.peakRssBytes,
  )
  return {
    pass: retainedPass && peakPass,
    retainedPass,
    peakPass,
    rows,
    samples,
  }
}

if (import.meta.main) {
  const {
    positionals,
    values: { quick },
  } = parseArgs({
    allowPositionals: true,
    options: { quick: { type: 'boolean' } },
  })
  if (positionals.length !== 4)
    throw Error(
      'Usage: node memory.mjs dist specialists-dir ccxt-dir single-dir [--quick]',
    )
  const args = [
    '--expose-gc',
    join(import.meta.dirname, 'binance-orders.mjs'),
    ...positionals,
  ]
  if (quick) args.push('--quick')
  const samples = []
  for (const { client, round } of schedule(quick)) {
    const raw = execFileSync(process.execPath, [...args, '--memory', client], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const sample = JSON.parse(raw)
    samples.push({ ...sample, round })
    if (samples.length === 1)
      args.push('--prefixLength', String(sample.prefixLength))
  }
  console.log(JSON.stringify(summarizeMemory(samples, quick), null, 2))
}
