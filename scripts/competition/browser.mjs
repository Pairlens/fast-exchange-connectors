// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Compare browser entry points from the same isolated consumer projects as
// the latency tests. Check a signed spot order through every exported factory.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { esbuildVersion } from './install.mjs'
import { sizesOf } from '../browser-pages.mjs'

const connector = '@pairlens/fast-exchange-connectors'
const clients = [
  { name: connector, project: 'candidate' },
  { name: connector, project: 'published' },
  { name: 'binance-api-node', project: 'single', exclude: 'https-proxy-agent' },
  { name: 'ccxt', project: 'unified', exclude: 'crypto' },
]
function entry(name, venues) {
  if (name === 'binance-api-node')
    return "const Binance=require('binance-api-node').default\nexport const create=options=>Binance(options)"
  const header =
    name === connector ? `import {createExchange} from '${connector}'\n` : ''
  return (
    header +
    venues
      .map((venue) => {
        const factory = venue === 'binance' ? 'create' : 'createOkx'
        if (name === connector)
          return `import {${venue}} from '${connector}/${venue}'\nexport const ${factory}=options=>createExchange(${venue},options)`
        return `import ${venue} from 'ccxt/${venue}.js'\nexport const ${factory}=options=>new ${venue}(options)`
      })
      .join('\n')
  )
}

// CCXT's browser build leaves out Node crypto (RSA and private key
// decryption). binance-api-node loads a proxy agent only on Node.
function browserOnly(exclude) {
  return {
    name: 'browser-only',
    setup(build) {
      build.onResolve({ filter: new RegExp('^' + exclude + '$') }, () => ({
        path: exclude,
        namespace: 'server-only',
      }))
      build.onLoad({ filter: /.*/, namespace: 'server-only' }, () => ({
        contents: 'module.exports={}',
      }))
    },
  }
}

function* builds() {
  for (const venues of [['binance'], ['binance', 'okx']]) {
    for (const client of clients) {
      if (client.project === 'single' && venues.length > 1) continue
      const filename = client.project + '-' + venues.join('-') + '.js'
      yield { ...client, venues, filename }
    }
  }
}

export const browserFiles = [
  'locks/tools/package.json',
  'locks/tools/package-lock.json',
  ...Array.from(builds(), (b) => 'browser/' + b.filename),
]

async function buildBrowser(work, out) {
  const { check } = await import('./browser-order.mjs')
  const esbuild = createRequire(join(work, 'tools/package.json'))('esbuild')
  for (const { name, project, exclude, venues, filename } of builds()) {
    const resolveDir = join(work, project)
    const result = await esbuild.build({
      plugins: exclude ? [browserOnly(exclude)] : [],
      stdin: {
        contents: entry(name, venues),
        resolveDir,
        sourcefile: 'app.js',
      },
      format: 'esm',
      bundle: true,
      platform: 'browser',
      minify: true,
      write: false,
      metafile: true,
    })
    assert.equal(result.outputFiles.length, 1)
    for (const file of Object.values(result.metafile.outputs))
      assert.equal(file.imports.length, 0)
    const file = result.outputFiles[0]
    for (const venue of venues) await check(name, venue, file.text)
    writeFileSync(join(out, filename), file.contents)
    console.error(filename, 'signed orders verified')
  }
}

// Recompute every size from saved bytes. Never run downloaded JavaScript
// while scoring a result or follow paths from a downloaded manifest.
export function summarizeBrowser(dir, versions) {
  const read = (file) =>
    JSON.parse(readFileSync(join(dir, 'locks/tools', file)))
  const pkg = read('package.json')
  const pin = read('package-lock.json').packages['node_modules/esbuild']
  assert.equal(pkg.dependencies.esbuild, pin.version)
  assert.equal(pin.version, esbuildVersion)
  assert.ok(pin.integrity)
  const rows = Array.from(
    builds(),
    ({ project, name, venues, filename, exclude }) => {
      const version = versions[project][name]
      assert.ok(version)
      const bytes = readFileSync(join(dir, 'browser', filename))
      assert.ok(bytes.length > 0, filename)
      const [minified, gzip, brotli] = sizesOf(bytes)
      return {
        project,
        name,
        version,
        venues,
        exclude,
        filename,
        minified,
        gzip,
        brotli,
      }
    },
  )
  return { esbuild: pin.version, rows }
}

export function browserReport({ esbuild, rows }) {
  const lines = [
    '## Browser trading bundles in bytes',
    '',
    'Each esbuild ' +
      esbuild +
      ' bundle signed a simulated market buy on each listed venue. All bundles used the same minification and compression settings.',
    '',
    '| Venues | Client | Minified | gzip | Brotli |',
    '|---|---|---:|---:|---:|',
  ]
  for (const {
    project,
    venues,
    name,
    version,
    minified,
    gzip,
    brotli,
  } of rows) {
    const client = project === 'candidate' ? 'Candidate' : name + ' ' + version
    lines.push(
      '| ' +
        [venues.join(' + '), client, minified, gzip, brotli].join(' | ') +
        ' |',
    )
  }
  lines.push(
    '',
    'The CCXT build imports individual REST exchanges and excludes Node crypto. The binance-api-node build excludes its Node proxy agent. Browser results are separate from the npm archive score.',
    '',
  )
  return lines.join('\n')
}

if (import.meta.main) await buildBrowser(...process.argv.slice(2))
