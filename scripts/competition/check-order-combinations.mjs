// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Run with node --test scripts/competition/check-order-combinations.mjs.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const script = join(import.meta.dirname, 'summarize-orders.mjs')
const clients = [
  'branch',
  'ccxt',
  'sdk',
  'sdk-node-hmac',
  'official',
  'api-node',
  'ygcc',
]

function writeRun(file, run, slow = false) {
  const rows = ['job,client,round,position,index,dispatch_us,done_us,skew_ms']
  for (const job of ['market', 'limit', 'cancel']) {
    for (let r = 1; r <= 14; r++) {
      for (let p = 0; p < clients.length; p++) {
        const client = clients[(4 + 2 * (run % 3) + r - 1 + p) % clients.length]
        const time = client === 'branch' ? 90 : client === 'ygcc' ? 100 : 110
        const prefix = [job, client, r, p + 1].join(',')
        for (let i = 1; i <= 300; i++) {
          const late = slow && client === 'branch' && job === 'market' && i <= 4
          const done = late ? 90.001 : time
          rows.push(`${prefix},${i},${time},${done},${run}`)
        }
      }
    }
  }
  writeFileSync(file, rows.join('\n') + '\n')
}

function check(files, ...options) {
  return spawnSync(
    process.execPath,
    [script, '--combinations', '--json', ...options, ...files],
    { encoding: 'utf8' },
  )
}

test('All balanced triples must pass even when the pooled and consecutive results pass', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'order-combinations-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const files = Array.from({ length: 12 }, (_, i) => join(folder, i + '.csv'))
  files.forEach((file, i) => writeRun(file, i))
  const sorted = [0, 3, 6, 9, 1, 4, 7, 10, 2, 5, 8, 11]
  const pass = check(sorted.map((i) => files[i]))
  assert.equal(pass.status, 0, pass.stderr)
  const report = JSON.parse(pass.stdout)
  assert.equal(report.combinations_passed, 64)
  assert.ok(report.metrics.every((row) => row.best_rival === 'ygcc'))
  assert.equal(report.calls_per_job_client, 50400)
  assert.equal(report.combinations[0].minimum_lead_pct, 10)
  assert.equal(
    new Set(report.combinations.map((row) => row.runs.join())).size,
    64,
  )
  assert.ok(report.combinations.every((row) => row.passed === 18))

  // Each affected run contributes 56 slower calls. Only the triple with
  // all three runs exceeds the 126 calls above p99. Its lead rounds to 10%.
  for (const i of [0, 4, 8]) writeRun(files[i], i, true)
  const fail = check(files, '--consistent')
  assert.equal(fail.status, 1)
  const result = JSON.parse(fail.stdout)
  assert.equal(result.passed, 18)
  assert.ok(result.groups.every((group) => group.passed === 18))
  assert.equal(result.combinations_passed, 63)
  const misses = result.combinations.filter((row) => row.passed !== 18)
  assert.equal(misses.length, 1)
  const [row] = misses
  assert.deepEqual(row.runs, [1, 5, 9])
  assert.deepEqual(row.misses, [row.worst])
  assert.equal(row.worst.branch_vs_best_pct, -10)
  assert.ok(row.minimum_lead_pct < 10)
  assert.match(fail.stderr, /market\/done\/p99 in runs 1,5,9/)

  const reject = (paths, reason, ...options) => {
    const invalid = check(paths, ...options)
    assert.equal(invalid.status, 1)
    assert.match(invalid.stderr, reason)
  }
  reject(files.slice(1), /exactly 12/)
  reject(files, /full bounded runs/, '--quick')
  reject(files.with(1, files[0]), /Duplicate input file/)
  writeRun(files[1], 0, true)
  reject(files, /Duplicate run data/)
  writeRun(files[1], 12)
  reject(files, /equal numbers/)
})
