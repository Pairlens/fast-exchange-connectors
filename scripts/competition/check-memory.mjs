// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { summarizeMemory } from './memory.mjs'
import { requireVersion } from './versions.mjs'

function panel() {
  const clients = [
    'sdk',
    'sdk-node-hmac',
    'official',
    'api-node',
    'ygcc',
    'branch',
    'ccxt',
  ]
  return [10, 8, 7, 11, 500].flatMap((growth, i) =>
    clients.map((_, j) => {
      const client = clients[(i + j) % clients.length]
      return {
        client,
        round: i + 1,
        calls: 9000,
        prefixLength: 10,
        before: { heapUsed: 50 + i, arrayBuffers: 3 },
        after: {
          heapUsed: 50 + i + (client === 'branch' ? growth : 15),
          arrayBuffers: 5,
        },
        peakRssBytes: (client === 'branch' ? 1500 : 1510) - i,
      }
    }),
  )
}

test('Memory compares median growth including buffers and requires an outright win', () => {
  const samples = panel()
  const { rows, pass } = summarizeMemory(samples)
  assert.ok(pass)
  assert.deepEqual(rows[0], {
    client: 'branch',
    retainedBytes: 12,
    peakRssBytes: 1498,
  })
  const ours = samples.filter((s) => s.client === 'branch')
  for (const sample of ours) sample.after.arrayBuffers += 5
  assert.equal(summarizeMemory(samples).pass, false)
  for (const sample of ours) sample.after.arrayBuffers++
  assert.equal(summarizeMemory(samples).pass, false)
})

test('Peak RSS compares absolute medians and a tie with one rival fails', () => {
  const samples = panel()
  const rival = samples.filter((s) => s.client === 'api-node')
  for (const sample of rival.slice(0, 2)) sample.peakRssBytes = 1200
  assert.ok(summarizeMemory(samples).pass)
  rival[2].peakRssBytes = 1498
  const tie = summarizeMemory(samples)
  assert.ok(tie.retainedPass)
  assert.equal(tie.peakPass, false)
  assert.equal(tie.pass, false)
  rival[2].peakRssBytes--
  assert.equal(summarizeMemory(samples).pass, false)
})

test('Every YGCC sample is required and YGCC can decide the memory result', () => {
  const samples = panel()
  assert.throws(() =>
    summarizeMemory(samples.filter((s) => s.client !== 'ygcc')),
  )
  for (const sample of samples.filter((s) => s.client === 'ygcc'))
    sample.after.heapUsed = sample.before.heapUsed + 10
  const result = summarizeMemory(samples)
  assert.ok(result.peakPass)
  assert.equal(result.retainedPass, false)
  assert.equal(result.pass, false)
})

test('Incomplete, duplicated and malformed samples cannot produce a memory win', () => {
  const samples = panel()
  assert.throws(() => summarizeMemory(samples.slice(0, -1)))
  assert.throws(() => summarizeMemory(samples.with(1, samples[0])))
  for (const invalid of [
    { calls: 9 },
    { prefixLength: 7 },
    { peakRssBytes: NaN },
    { after: samples[0].before },
  ])
    assert.throws(() =>
      summarizeMemory(samples.with(0, { ...samples[0], ...invalid })),
    )
})

test('A lock supersedes historical pins and rejects missing or mismatched clients', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'benchmark-lock-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = 'node_modules/@binance/spot'
  mkdirSync(join(root, path), { recursive: true })
  writeFileSync(join(root, path, 'package.json'), '{"version":"2.0.0"}')
  const check = () => requireVersion(root, '@binance/spot', '1.0.0')
  assert.throws(check)
  requireVersion(root, '@binance/spot', '2.0.0')
  const lock = (packages) =>
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages }))
  lock({ [path]: { version: '2.0.0' } })
  check()
  lock({ [path]: { version: '3.0.0' } })
  assert.throws(check)
  lock({})
  assert.throws(check, /Missing lock entry/)
})
