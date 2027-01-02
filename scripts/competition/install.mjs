// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { requireVersion } from './versions.mjs'

const read = (file) => JSON.parse(readFileSync(file))
const connector = '@pairlens/fast-exchange-connectors'
export const projects = {
  candidate: [connector],
  published: [connector],
  unified: ['ccxt'],
  specialists: ['binance', '@binance/spot', 'axios'],
  single: ['binance-api-node'],
  ygcc: ['@ygcc/ygcc'],
}

function npm(cwd, ...args) {
  return execFileSync(
    'npm',
    [...args, '--ignore-scripts', '--no-fund', '--no-audit'],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 16 * 1024 * 1024,
    },
  )
}

function pack(spec, dir) {
  const [pkg] = JSON.parse(
    npm('.', 'pack', spec, '--pack-destination', dir, '--json'),
  )
  const { name, version, size, unpackedSize, integrity, filename } = pkg
  if (spec === '.') renameSync(join(dir, filename), join(dir, 'candidate.tgz'))
  return { name, version, size, unpackedSize, integrity }
}

function installProject(dir, evidence, replay, project, specs) {
  const files = ['package.json', 'package-lock.json']
  if (replay) {
    for (const file of files)
      copyFileSync(join(replay, 'locks', project, file), join(dir, file))
  } else {
    writeFileSync(join(dir, 'package.json'), '{"private":true}\n')
    npm(
      dir,
      'install',
      '--prefer-online',
      '--package-lock-only',
      '--save-exact',
      ...specs,
    )
  }
  for (const file of files) copyFileSync(join(dir, file), join(evidence, file))
  npm(dir, 'ci')
}

// Keep the browser tool separate from the clients. Use the same esbuild
// version as the published package smoke test, including on fresh runs.
export const esbuildVersion = '0.28.2'
export function installBundler(work, out, replay) {
  const dir = join(work, 'tools')
  const evidence = join(out, 'locks', 'tools')
  mkdirSync(dir)
  mkdirSync(evidence, { recursive: true })
  const version = esbuildVersion
  installProject(dir, evidence, replay, 'tools', ['esbuild@' + version])
  requireVersion(dir, 'esbuild')
  assert.equal(
    read(join(dir, 'node_modules/esbuild/package.json')).version,
    version,
  )
}

// Keep the clients out of the library dependency graph. Each project has
// its own module resolution and an archived lock including transitive pins.
export function install(work, out, replay) {
  const sizes = []
  const versions = {}
  const roots = {}
  for (const [project, names] of Object.entries(projects)) {
    const dir = (roots[project] = join(work, project))
    const evidence = join(out, 'locks', project)
    mkdirSync(dir)
    mkdirSync(evidence, { recursive: true })
    const local = project === 'candidate'
    const candidate = local && pack('.', dir)
    const specs = local ? ['./candidate.tgz'] : names.map((n) => n + '@latest')
    installProject(dir, evidence, replay, project, specs)
    const manifest = read(join(dir, 'package.json'))
    const lock = read(join(dir, 'package-lock.json'))
    versions[project] = {}
    for (const name of names) {
      const pin = lock.packages['node_modules/' + name]
      const spec = local ? 'file:candidate.tgz' : pin.version
      assert.equal(manifest.dependencies[name], spec, name)
      requireVersion(dir, name)
      versions[project][name] = pin.version
      if (project === 'published' || name === 'axios') continue
      const packed = candidate || pack(name + '@' + pin.version, dir)
      assert.equal(packed.name, name)
      assert.equal(packed.version, pin.version)
      assert.ok(pin.integrity)
      assert.equal(packed.integrity, pin.integrity, name)
      sizes.push(packed)
    }
  }
  // Resolve the installed public entry on both sides. A package can
  // select a different module graph for Node and the browser.
  const candidate = nodeEntries(roots.candidate)
  return {
    versions,
    sizes,
    orderArgs: [
      candidate,
      roots.specialists,
      roots.unified,
      roots.single,
      roots.ygcc,
    ],
    cpuArgs: [nodeEntries(roots.published), candidate, roots.unified],
  }
}

// Verify the layout used by the workers before timing any client.
export function nodeEntries(dir) {
  const local = createRequire(join(dir, 'package.json'))
  const root = dirname(local.resolve(connector))
  assert.equal(local.resolve(connector), join(root, 'index.js'))
  for (const venue of ['binance', 'okx']) {
    assert.equal(
      local.resolve(connector + '/' + venue),
      join(root, 'exchanges', venue + '.js'),
    )
  }
  return root
}
