// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { execFileSync } from 'node:child_process'
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { cpus, release, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { install } from './install.mjs'
import { checksums, score } from './score.mjs'

const {
  values: { quick, replay, out: destination },
} = parseArgs({
  options: {
    quick: { type: 'boolean', default: false },
    replay: { type: 'string' },
    out: { type: 'string' },
  },
})
const out = resolve(destination ?? join('competition-out', String(Date.now())))
mkdirSync(resolve(out, '..'), { recursive: true })
mkdirSync(out)
console.error('Writing evidence to', out)
const write = (file, data) =>
  writeFileSync(join(out, file), JSON.stringify(data, null, 2) + '\n')
const version = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: 'utf8' }).trim()
const info = {
  started: new Date().toISOString(),
  quick,
  replay: !!replay,
  commit: version('git', 'rev-parse', 'HEAD'),
  modified: !!version(
    'git',
    'status',
    '--porcelain',
    '--',
    'src',
    'platform',
    'scripts',
    'bun.lock',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
    'package.json',
    'tsconfig.json',
  ),
  node: process.version,
  npm: version('npm', '--version'),
  bun: version('bun', '--version'),
  cpu: cpus()[0]?.model,
  os: process.platform,
  release: release(),
  arch: process.arch,
}
write('run.json', info)

function collect(script, file, args, run = 0) {
  console.error('Measuring', file)
  const fd = openSync(join(out, file), 'wx')
  try {
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, script + '.mjs'), ...args],
      {
        env: { ...process.env, RUN: String(run), QUICK: quick ? '1' : '0' },
        stdio: ['ignore', fd, 'inherit'],
      },
    )
  } finally {
    closeSync(fd)
  }
}

execFileSync('bun', ['run', 'build'], { stdio: 'inherit' })
const work = mkdtempSync(join(tmpdir(), 'connectors-'))
try {
  const { orderArgs, cpuArgs, sizes, versions } = install(work, out, replay)
  write('run.json', { ...info, versions })
  write('sizes.json', sizes)
  console.error(versions)
  const mode = quick ? ['--quick'] : []
  for (let n = 0; n < (quick ? 1 : 12); n++)
    collect(
      'binance-orders',
      'orders-' + String(n + 1).padStart(2, '0') + '.csv',
      [...orderArgs, ...mode],
      n % 3,
    )
  for (const name of ['rest', 'stream'])
    collect(name, name + '.csv', [...cpuArgs, ...mode])
  collect('binance-clients', 'binance-clients.csv', [
    cpuArgs[0],
    cpuArgs[1],
    orderArgs[1],
  ])
  collect('memory', 'memory.json', [...orderArgs, ...mode])
} finally {
  rmSync(work, { recursive: true, force: true })
}
writeFileSync(join(out, 'SHA256SUMS'), checksums(out, quick))
const { report, ...results } = score(out)
write('results.json', results)
writeFileSync(join(out, 'report.md'), report)
console.log(report)
if (!quick && !results.pass) process.exitCode = 1
