// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))

export function requireVersion(root, name, historical) {
  // The original reproduction command used npm install --no-save without
  // a lock. A new run pins the complete dependency graph in each project.
  const lock = resolve(root, 'package-lock.json')
  const version = existsSync(lock)
    ? read(lock).packages['node_modules/' + name]?.version
    : historical
  assert.ok(version, 'Missing lock entry for ' + name)
  const installed = read(resolve(root, 'node_modules', name, 'package.json'))
  assert.equal(installed.version, version, name)
}
