// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Compare two real npm installs. Only this temporary project needs these
// bundlers. Use "bun run bench:sites okx" for a quick check.
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { browserPages, sizesOf } from './browser-pages.mjs'

const root = join(import.meta.dirname, '..')
const { name, exports: entries } = JSON.parse(
  readFileSync(join(root, 'package.json')),
)
const release = '0.2.3'
const pages = [...browserPages(name, entries)]
if (!pages.length) throw new Error('No exchange imports were found.')
const wanted = process.argv.slice(2)
for (const symbol of wanted)
  if (!pages.some((p) => p.symbol === symbol))
    throw new Error(`There is no exchange import named ${symbol}`)

const work = mkdtempSync(join(tmpdir(), 'fec-sites-'))

function install(dir, ...packages) {
  const cwd = join(work, dir)
  mkdirSync(cwd)
  writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}')
  execFileSync(
    'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--no-save',
      ...packages,
    ],
    { cwd },
  )
  return cwd
}

function builders() {
  const dir = install(
    'tools',
    'esbuild@0.28.2',
    'vite@8.4.6',
    'webpack@5.114.5',
  )
  const load = createRequire(join(dir, 'package.json'))
  const esbuild = load('esbuild')
  const webpack = load('webpack')
  const vite = import(pathToFileURL(load.resolve('vite')))
  return {
    esbuild(cwd) {
      const { outputFiles } = esbuild.buildSync({
        absWorkingDir: cwd,
        entryPoints: ['app.mjs'],
        platform: 'browser',
        format: 'esm',
        bundle: true,
        minify: true,
        write: false,
      })
      if (outputFiles.length !== 1)
        throw new Error('Expected one esbuild output')
      return outputFiles[0].contents
    },
    bun(cwd) {
      return execFileSync(
        'bun',
        ['build', '--minify', '--target=browser', '--format=esm', './app.mjs'],
        { cwd },
      )
    },
    async vite(cwd) {
      const result = await (
        await vite
      ).build({
        root: cwd,
        configFile: false,
        publicDir: false,
        logLevel: 'error',
        build: {
          write: false,
          target: 'es2022',
          rolldownOptions: { input: join(cwd, 'app.mjs') },
        },
      })
      const files = [result].flat().flatMap((bundle) => bundle.output)
      if (files.length !== 1 || files[0].type !== 'chunk')
        throw new Error('Expected one Vite output')
      return Buffer.from(files[0].code)
    },
    async webpack(cwd) {
      const options = {
        context: cwd,
        mode: 'production',
        devtool: false,
        target: ['web', 'es2022'],
        entry: './app.mjs',
        experiments: { outputModule: true },
        output: { path: join(cwd, 'out'), filename: 'app.js', module: true },
      }
      const stats = await new Promise((resolve, reject) =>
        webpack(options, (error, stats) =>
          error ? reject(error) : resolve(stats),
        ),
      )
      if (stats.hasErrors())
        throw new Error(stats.toString({ all: false, errors: true }))
      if (stats.compilation.chunks.size !== 1)
        throw new Error('Expected one webpack chunk')
      return readFileSync(join(cwd, 'out', 'app.js'))
    },
  }
}

try {
  const answer = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--pack-destination', work], {
      cwd: root,
    }),
  )
  const [info] = Array.isArray(answer) ? answer : Object.values(answer)
  const before = install('before', name + '@' + release)
  const after = install('after', join(work, info.filename))
  const tools = Object.entries(builders())
  const failed = []
  console.log(
    `Bytes minified, gzip and Brotli. Version ${release} followed by this build.`,
  )
  for (const { symbol, page } of pages) {
    if (wanted.length && !wanted.includes(symbol)) continue
    for (const label of [symbol + 'Prices', symbol]) {
      for (const cwd of [before, after])
        writeFileSync(join(cwd, 'app.mjs'), page(label))
      for (const [tool, build] of tools) {
        const old = sizesOf(await build(before))
        const now = sizesOf(await build(after))
        console.log(label, tool, ...old, 'to', ...now)
        if (!now[0] || now.some((size, i) => size >= old[i]))
          failed.push(label + ' in ' + tool)
      }
    }
  }
  if (failed.length)
    throw new Error('Some sizes did not shrink for ' + failed.join(', '))
} finally {
  rmSync(work, { recursive: true, force: true })
}
