// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Score complete raw rotations. A different ID schedule cannot be substituted
// for one that failed, even by renaming the files or directories.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const root = process.argv[2]
if (!root || process.argv.length !== 3)
  throw new Error('Supply the parent directory of the ordered and mixed runs.')

const header = [
  'ids',
  'venue',
  'job',
  'metric',
  'branch_us',
  'pairlens_us',
  'ygcc_us',
  'ccxt_us',
  'reduction_vs_branch_pct',
  'lead_vs_ygcc_pct',
  'at_least_10_pct',
]
const lines = [header.join(',')]
const pct = (value, base) => (100 * (1 - value / base)).toFixed(4)
let passed = true
for (const ids of ['ordered', 'mixed']) {
  const files = ['bybit', 'okx'].flatMap((venue) =>
    [0, 1, 2, 3].map((run) => join(root, ids, venue + '-' + run + '.csv')),
  )
  const summary = execFileSync(
    process.execPath,
    [join(import.meta.dirname, 'score.mjs'), '--ids', ids, ...files],
    { encoding: 'utf8' },
  )
    .trim()
    .split('\n')
  const metrics = summary.shift().split(',').slice(4)
  const groups = new Map()
  for (const line of summary) {
    const [venue, job, client, run, ...values] = line.split(',')
    if (run !== 'median') continue
    const key = venue + ',' + job
    const group = groups.get(key) ?? {}
    group[client] = values.map(Number)
    groups.set(key, group)
  }
  let wins = 0,
    leads = 0,
    total = 0,
    cpu
  for (const [operation, group] of groups) {
    for (const [i, metric] of metrics.entries()) {
      const t = group.pairlens[i],
        y = group.ygcc[i],
        c = group.control[i]
      // score.mjs prints up to five decimal places. Compare integer units so
      // an exact 10% margin always passes, even at a rounding boundary.
      const good = 10 * Math.round(t * 1e5) <= 9 * Math.round(y * 1e5)
      const latency = metric !== 'cpu_us'
      if (latency) {
        total++
        wins += Number(t < y)
        leads += Number(good)
      } else if (operation === 'okx,market') cpu = { t, c }
      lines.push(
        [
          ids,
          operation,
          metric,
          c,
          t,
          y,
          group.ccxt[i],
          pct(t, c),
          pct(t, y),
          latency ? good : '',
        ].join(','),
      )
    }
  }
  assert.equal(total, 36)
  assert.ok(cpu)
  console.error(
    `${ids} IDs. Pairlens beat YGCC on ${wins}/36 latency metrics and led by at least 10% on ${leads}/36. OKX market buy process CPU was ${cpu.t} µs versus ${cpu.c} µs on the branch.`,
  )
  if (leads !== total || cpu.t > cpu.c) passed = false
}
console.log(lines.join('\n'))
if (!passed) process.exitCode = 1
