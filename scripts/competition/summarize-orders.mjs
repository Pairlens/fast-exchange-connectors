// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Summarize one or more binance-orders.mjs runs. Keep the two schedules
// separate. Negative branch_vs_best_pct means the branch took less time.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

const {
  positionals: files,
  values: { quick, json, gate, consistent },
} = parseArgs({
  allowPositionals: true,
  options: {
    quick: { type: 'boolean' },
    json: { type: 'boolean' },
    gate: { type: 'boolean' },
    consistent: { type: 'boolean' },
  },
})
if (!files.length)
  throw Error(
    'Usage: node summarize-orders.mjs [--quick] [--json] [--gate] [--consistent] run0.csv [run1.csv ...]',
  )

const jobs = ['market', 'limit', 'cancel']
const clients = [
  'branch',
  'ccxt',
  'sdk',
  'sdk-node-hmac',
  'official',
  'api-node',
]
const stages = ['dispatch', 'done']
const rounds = quick ? 1 : 12
const count = quick ? 3 : 300
const samples = new Map()
const groupRotations = new Set()
const seen = new Set()
const rotations = new Map()
const columns = 'job,client,round,position,index,dispatch_us,done_us'
let schedule

// Check the complete rotating schedule. A missing, duplicated or swapped
// request must not silently change the weight of a client or a round.
function read(file) {
  const raw = readFileSync(file, 'utf8').trimEnd().replaceAll('\r\n', '\n')
  if (consistent) {
    const id = createHash('sha256').update(raw).digest('hex')
    assert.ok(!seen.has(id), 'Duplicate run data in ' + file)
    seen.add(id)
  }
  const [header, ...lines] = raw.split('\n')
  assert.ok(
    header === columns || header === columns + ',skew_ms',
    'Unexpected CSV columns',
  )
  const kind = header === columns ? 'burst' : 'bounded'
  schedule ??= kind
  assert.equal(kind, schedule, 'Keep burst and bounded runs separate')
  assert.equal(
    lines.length,
    jobs.length * rounds * clients.length * count,
    'Incomplete run',
  )
  const first = clients.indexOf(lines[0].split(',')[1])
  assert.equal(first % 2, quick ? 1 : 0, 'Unexpected first position')
  rotations.set(first, (rotations.get(first) ?? 0) + 1)
  if (consistent) {
    assert.ok(
      !groupRotations.has(first),
      'Each group needs three distinct rotations',
    )
    groupRotations.add(first)
    if (groupRotations.size === 3) groupRotations.clear()
  }
  let offset = 0
  for (const job of jobs) {
    for (let round = 1; round <= rounds; round++) {
      for (let p = 0; p < clients.length; p++) {
        const client = clients[(first + round - 1 + p) % clients.length]
        const key = job + '/' + client
        if (!samples.has(key)) samples.set(key, { dispatch: [], done: [] })
        const group = samples.get(key)
        for (let i = 1; i <= count; i++) {
          const parts = lines[offset++].split(',')
          const [operation, name, r, pos, index, d, t, skew] = parts
          assert.ok(
            parts.length === (kind === 'burst' ? 7 : 8) &&
              operation === job &&
              name === client &&
              +r === round &&
              +pos === p + 1 &&
              +index === i,
            'Unexpected trial at ' + file + ' line ' + (offset + 1),
          )
          assert.ok(+d > 0 && +d <= +t && Number.isFinite(+t), 'Invalid timing')
          if (kind === 'bounded')
            assert.ok(
              skew !== '' &&
                Number.isInteger(+skew) &&
                +skew > -4900 &&
                +skew < 500,
              'Invalid clock skew',
            )
          group.dispatch.push(+d)
          group.done.push(+t)
        }
      }
    }
  }
}
assert.equal(
  new Set(files.map((file) => resolve(file))).size,
  files.length,
  'Duplicate input file',
)
for (const file of files) read(file)
const balanced = rotations.size === 3 && new Set(rotations.values()).size === 1
if (consistent && files.length < 6)
  throw Error('Consistency requires two or more groups of three runs.')
if ((gate || consistent) && (quick || schedule !== 'bounded' || !balanced))
  throw Error(
    'The gate requires equal numbers of full bounded runs with RUN=0, 1 and 2.',
  )

// Pool individual calls across runs. Use the ordinary median for p50 and
// nearest ranks for p95 and p99, matching the original experiments.
function percentiles(values) {
  values.sort((a, b) => a - b)
  const n = values.length
  const half = Math.floor(n / 2)
  return {
    p50: n % 2 ? values[half] : (values[half - 1] + values[half]) / 2,
    p95: values[Math.ceil(0.95 * n) - 1],
    p99: values[Math.ceil(0.99 * n) - 1],
  }
}

// Samples are appended in file order. Slice each consecutive set of
// three launches before sorting anything for the pooled percentiles.
function measure(start, end) {
  const metrics = []
  for (const job of jobs) {
    for (const stage of stages) {
      const stats = clients.map((c) =>
        percentiles(samples.get(job + '/' + c)[stage].slice(start, end)),
      )
      for (const percentile of ['p50', 'p95', 'p99']) {
        const times = stats.map((row) => row[percentile])
        // Observations are quantized to 0.001 us. The median of two
        // observations and its 90% target need at most five decimal places.
        const [branch, ...rivals] = times.map((value) => +value.toFixed(4))
        const best = Math.min(...rivals)
        const target = +(0.9 * best).toFixed(5)
        metrics.push({
          job,
          stage,
          percentile,
          ...Object.fromEntries(
            clients.map((c, i) => [c + '_us', +times[i].toFixed(4)]),
          ),
          best_rival: clients[rivals.indexOf(best) + 1],
          branch_vs_best_pct: +((branch / best - 1) * 100).toFixed(2),
          target_us: target,
          meets_target: branch <= target,
        })
      }
    }
  }
  return metrics
}

const groups = []
if (consistent) {
  const size = 3 * rounds * count
  for (let i = 0; i < files.length / 3; i++) {
    const rows = measure(i * size, (i + 1) * size)
    const misses = rows.filter((row) => !row.meets_target)
    const passed = rows.length - misses.length
    groups.push({ group: i + 1, passed, misses })
    console.error(
      'Group',
      i + 1,
      passed + '/' + rows.length,
      ...misses.map((row) => [row.job, row.stage, row.percentile].join('/')),
    )
    if (misses.length) process.exitCode = 1
  }
}
const metrics = measure()
const passed = metrics.filter((row) => row.meets_target).length
const calls = files.length * rounds * count
if (json)
  console.log(
    JSON.stringify(
      {
        schedule,
        runs: files.length,
        calls_per_job_client: calls,
        passed,
        ...(consistent ? { groups } : {}),
        metrics,
      },
      null,
      2,
    ),
  )
else {
  console.log(Object.keys(metrics[0]).join(','))
  for (const row of metrics) console.log(Object.values(row).join(','))
}
console.error(
  schedule,
  files.length,
  'runs,',
  calls,
  'calls per client and job,',
  passed + '/' + metrics.length,
  'at least 10% below the best rival',
)
if ((gate || consistent) && passed !== metrics.length) process.exitCode = 1
