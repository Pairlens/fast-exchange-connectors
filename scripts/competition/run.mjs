// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { execFileSync } from 'node:child_process'
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { cpus, release, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { install, installBundler } from './install.mjs'
import { checksums, score } from './score.mjs'

const {
  values: { browser: withBrowser, quick, replay, out: destination },
} = parseArgs({
  options: {
    browser: { type: 'boolean', default: false },
    quick: { type: 'boolean', default: false },
    replay: { type: 'string' },
    out: { type: 'string' },
  },
})
// A replay keeps the browser comparison if the original run included it.
const browser =
  withBrowser ||
  (!!replay &&
    JSON.parse(readFileSync(join(replay, 'run.json'))).browser === true)
const out = resolve(destination ?? join('competition-out', String(Date.now())))
mkdirSync(resolve(out, '..'), { recursive: true })
mkdirSync(out)
console.error('Writing evidence to', out)
const write = (file, data) =>
  writeFileSync(join(out, file), JSON.stringify(data, null, 2) + '\n')
const version = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: 'utf8' }).trim()
const info = {
  browser,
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
  collect('rest', 'rest.csv', [...cpuArgs, orderArgs[4], ...mode])
  collect('stream', 'stream.csv', [...cpuArgs, ...mode])
  collect('binance-clients', 'binance-clients.csv', [
    cpuArgs[0],
    cpuArgs[1],
    orderArgs[1],
  ])
  collect('memory', 'memory.json', [...orderArgs, ...mode])
  if (browser) {
    console.error('Measuring browser bundles')
    installBundler(work, out, replay)
    const dir = join(out, 'browser')
    mkdirSync(dir)
    execFileSync(
      process.execPath,
      [
        '--experimental-vm-modules',
        join(import.meta.dirname, 'browser.mjs'),
        work,
        dir,
      ],
      { stdio: 'inherit' },
    )
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
writeFileSync(join(out, 'SHA256SUMS'), checksums(out, quick))
const { report, ...results } = score(out)
write('results.json', results)
writeFileSync(join(out, 'report.md'), report)
console.log(report)
if (!quick && !results.pass) process.exitCode = 1
