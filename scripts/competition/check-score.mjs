// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projects } from './install.mjs'
import { packages, checkPins, checksums, score } from './score.mjs'

test('Packed and unpacked bytes are independent and every rival counts', () => {
  const panel = [
    '@pairlens/fast-exchange-connectors',
    'ccxt',
    'binance',
    '@binance/spot',
    'binance-api-node',
    '@ygcc/ygcc',
  ].map((name, i) => ({ name, size: i + 100, unpackedSize: i + 200 }))
  assert.equal(packages(panel).packed, true)
  panel.at(-1).size = 99
  assert.equal(packages(panel).packed, false)
  assert.equal(packages(panel).unpacked, true)
  panel[2].unpackedSize = 200
  assert.equal(packages(panel).unpacked, false)
  assert.throws(() => packages(panel.slice(0, -1)))
  panel[1].size = 0
  assert.throws(() => packages(panel))
})

test('Rescoring checks the saved versions, archive integrity and raw samples', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'benchmark-evidence-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const save = (file, value) =>
    writeFileSync(join(dir, file), JSON.stringify(value))
  const versions = {}
  const sizes = []
  for (const [project, names] of Object.entries(projects)) {
    const root = 'locks/' + project + '/'
    mkdirSync(join(dir, root), { recursive: true })
    const dependencies = {}
    const packages = { '': { dependencies } }
    versions[project] = {}
    for (const name of names) {
      const version = (versions[project][name] = '1.2.3')
      const integrity = 'sha512-example'
      dependencies[name] =
        project === 'candidate' ? 'file:candidate.tgz' : version
      packages['node_modules/' + name] = { version, integrity }
      if (project !== 'published' && name !== 'axios')
        sizes.push({ name, version, integrity })
    }
    save(root + 'package.json', { dependencies })
    save(root + 'package-lock.json', { packages })
  }
  checkPins(dir, versions, sizes)
  assert.throws(() =>
    checkPins(
      dir,
      versions,
      sizes.with(0, { ...sizes[0], integrity: 'changed' }),
    ),
  )
  assert.throws(() =>
    checkPins(dir, { ...versions, unified: { ccxt: '9.0.0' } }, sizes),
  )
  save('run.json', { quick: true, versions })
  for (const file of [
    'orders-01.csv',
    'sizes.json',
    'memory.json',
    'rest.csv',
    'stream.csv',
    'binance-clients.csv',
  ])
    save(file, 1)
  writeFileSync(join(dir, 'SHA256SUMS'), checksums(dir, true))
  save('orders-01.csv', 2)
  assert.throws(() => score(dir), /input changed/)
})
