// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { projects } from './install.mjs'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { browserFiles, browserReport, summarizeBrowser } from './browser.mjs'
import { summarizeCpu } from './cpu.mjs'
import { summarizeMemory } from './memory.mjs'

const read = (dir, file) => JSON.parse(readFileSync(join(dir, file)))

function orderFiles(quick) {
  return Array.from(
    { length: quick ? 1 : 12 },
    (_, i) => 'orders-' + String(i + 1).padStart(2, '0') + '.csv',
  )
}

// Only hash known inputs. Never follow paths supplied by a checksum file.
export function checksums(dir, quick) {
  const inputs = [
    'run.json',
    'sizes.json',
    'memory.json',
    'rest.csv',
    'stream.csv',
    'binance-clients.csv',
    ...orderFiles(quick),
    ...(read(dir, 'run.json').browser ? browserFiles : []),
    ...Object.keys(projects).flatMap((name) => [
      'locks/' + name + '/package.json',
      'locks/' + name + '/package-lock.json',
    ]),
  ]
  return inputs
    .map((file) => {
      const hash = createHash('sha256').update(readFileSync(join(dir, file)))
      return hash.digest('hex') + '  ' + file + '\n'
    })
    .join('')
}

export function checkPins(dir, versions, sizes) {
  for (const [project, names] of Object.entries(projects)) {
    const root = join(dir, 'locks', project)
    const { dependencies } = read(root, 'package.json')
    const lock = read(root, 'package-lock.json').packages
    assert.deepEqual(dependencies, lock[''].dependencies)
    assert.deepEqual(Object.keys(dependencies).sort(), [...names].sort())
    for (const name of names) {
      const pin = lock['node_modules/' + name]
      assert.equal(versions[project][name], pin.version, name)
      assert.equal(
        dependencies[name],
        project === 'candidate' ? 'file:candidate.tgz' : pin.version,
        name,
      )
      assert.ok(pin.integrity, name)
      if (project === 'published' || name === 'axios') continue
      const packed = sizes.find((row) => row.name === name)
      assert.equal(packed.version, pin.version, name)
      assert.equal(packed.integrity, pin.integrity, name)
    }
  }
}

export function packages(rows) {
  assert.deepEqual(
    rows.map((row) => row.name),
    [
      '@pairlens/fast-exchange-connectors',
      'ccxt',
      'binance',
      '@binance/spot',
      'binance-api-node',
      '@ygcc/ygcc',
    ],
  )
  const [ours, ...others] = rows
  function smallest(key) {
    for (const row of rows)
      assert.ok(Number.isSafeInteger(row[key]) && row[key] > 0, key)
    return others.every((row) => ours[key] < row[key])
  }
  return { packed: smallest('size'), unpacked: smallest('unpackedSize'), rows }
}

function latency(dir, quick) {
  const files = orderFiles(quick)
  const args = quick ? ['--quick'] : ['--consistent', '--combinations']
  const result = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, 'summarize-orders.mjs'),
      '--json',
      ...args,
      ...files,
    ],
    { cwd: dir, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  )
  if (result.error) throw result.error
  if (!result.stdout || ![0, 1].includes(result.status))
    throw Error(result.stderr || 'Order scoring failed.')
  const data = JSON.parse(result.stdout)
  assert.equal(data.schedule, 'bounded')
  assert.equal(data.metrics.length, 18)
  if (!quick) {
    assert.equal(data.groups.length, 4)
    assert.equal(data.combinations.length, 64)
  }
  return { ...data, pass: !quick && result.status === 0 }
}

export function score(dir) {
  const run = read(dir, 'run.json')
  const { quick } = run
  assert.equal(typeof quick, 'boolean')
  if (readFileSync(join(dir, 'SHA256SUMS'), 'utf8') !== checksums(dir, quick))
    throw Error('A benchmark input changed after collection.')
  const size = packages(read(dir, 'sizes.json'))
  checkPins(dir, run.versions, size.rows)
  const browser = run.browser ? summarizeBrowser(dir, run.versions) : undefined
  const memory = summarizeMemory(read(dir, 'memory.json').samples, quick)
  const cpu = summarizeCpu(dir, quick)
  const orders = latency(dir, quick)
  const pass =
    orders.pass && cpu.pass && memory.pass && size.packed && size.unpacked
  const lines = [
    '# Connector benchmark',
    '',
    quick
      ? '**Quick check only. No ranking.**'
      : pass
        ? '**All targets passed.**'
        : '**Some targets failed.**',
    '',
    'Commit ' +
      run.commit +
      (run.modified ? ' with local edits' : '') +
      '. Node ' +
      run.node +
      ', Bun ' +
      run.bun +
      ' on ' +
      run.os +
      ' ' +
      run.arch +
      '.',
    'Published reference ' +
      Object.values(run.versions.published)[0] +
      '. Offline replies only.',
    '',
  ]
  const status = (ok) => (quick ? 'Sample' : ok ? 'Pass' : 'Fail')
  if (!quick) {
    const worst = orders.combinations.reduce((a, b) =>
      a.minimum_lead_pct < b.minimum_lead_pct ? a : b,
    )
    const { job, stage, percentile } = worst.worst
    lines.push(
      '| Target | Result |',
      '|---|---|',
      '| Signed order latency, 10% lead | ' +
        status(orders.pass) +
        ' (' +
        orders.passed +
        '/18 pooled, ' +
        orders.combinations_passed +
        '/64 combinations, ' +
        orders.groups.filter((g) => g.passed === 18).length +
        '/4 groups) |',
      '| Lowest median CPU per comparable operation | ' +
        status(cpu.pass) +
        ' (' +
        cpu.rows.filter((r) => r.pass).length +
        '/19) |',
      '| Smallest npm archive | ' + status(size.packed) + ' |',
      '| Smallest unpacked package | ' + status(size.unpacked) + ' |',
      '| Lowest median retained memory | ' + status(memory.retainedPass) + ' |',
      '| Lowest median peak RSS | ' + status(memory.peakPass) + ' |',
      '',
      'The smallest lead was ' +
        worst.minimum_lead_pct.toFixed(2) +
        '% on ' +
        [job, stage, percentile].join('/') +
        ' in launches ' +
        worst.runs.join(', ') +
        '. The combinations share twelve launches.',
      '',
    )
  }
  lines.push(
    '## npm packages in bytes',
    '',
    '| Library | Version | Packed | Unpacked |',
    '|---|---|---:|---:|',
  )
  for (const p of size.rows)
    lines.push(
      '| ' + [p.name, p.version, p.size, p.unpackedSize].join(' | ') + ' |',
    )
  lines.push(
    '',
    '## Memory in bytes',
    '',
    quick
      ? 'One short sample per client.'
      : 'Each median covers five processes with 9,000 signed requests apiece. Retained bytes include heap and array buffers after garbage collection. Peak RSS includes the process.',
    '',
    '| Client | Retained | Peak RSS |',
    '|---|---:|---:|',
  )
  for (const r of memory.rows)
    lines.push(
      '| ' + [r.client, r.retainedBytes, r.peakRssBytes].join(' | ') + ' |',
    )
  lines.push(
    '',
    '## Signed Binance Spot orders in microseconds',
    '',
    'The branch is the local package. The sdk and sdk-node-hmac rows use binance, official uses @binance/spot, api-node uses binance-api-node and ygcc uses @ygcc/ygcc.',
    '',
    '| Operation | Stage | Percentile | Candidate | Best rival | Rival time | 10% lead |',
    '|---|---|---|---:|---|---:|---|',
  )
  for (const r of orders.metrics)
    lines.push(
      '| ' +
        [
          r.job,
          r.stage,
          r.percentile,
          r.branch_us,
          r.best_rival,
          r[r.best_rival + '_us'],
          status(r.meets_target),
        ].join(' | ') +
        ' |',
    )
  lines.push(
    '',
    '## Median CPU time per call in microseconds',
    '',
    '| Operation | Published | Candidate | Best rival | Rival time | Fastest |',
    '|---|---:|---:|---|---:|---|',
  )
  for (const r of [...cpu.rows, ...cpu.native])
    lines.push(
      '| ' +
        [
          r.operation,
          r.times.main.toFixed(3),
          r.branchUs.toFixed(3),
          r.bestClient,
          r.bestUs.toFixed(3),
          status(r.pass),
        ].join(' | ') +
        ' |',
    )
  lines.push(
    '',
    'The final four rows compare numeric output with raw SDK replies. These four rows are informational. Package sizes exclude dependencies. See docs/benchmark.md for the workload, client names and replay instructions.',
    '',
  )
  if (browser) lines.push(browserReport(browser))
  return {
    pass: quick ? null : pass,
    browser,
    orders,
    size,
    cpu,
    memory,
    report: lines.join('\n'),
  }
}

if (import.meta.main) {
  const result = score(process.argv[2])
  console.log(result.report)
  if (result.pass === false) process.exitCode = 1
}
