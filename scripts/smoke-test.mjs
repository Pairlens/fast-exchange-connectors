// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// What somebody gets who installs the package.
//
// Packs it exactly as npm would publish it, and in a project of its own:
//
//   1. Loads every entry point in Node.
//   2. Streams a book in Node from an exchange that is made up.
//   3. Bundles it with esbuild, which knows nothing of TypeScript, and says how
//      much of it a web page has to load.
//   4. Reads its declarations, and the examples of the README, with each major
//      version of TypeScript that people still build with.
//   5. With --test-built, runs the test suite against the installed JavaScript.

import { checkSigners } from './check-signers.mjs'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import {
  browserOptions,
  browserPages,
  fitsBudget,
  sizesOf,
} from './browser-pages.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const { values, positionals, maxGrowth } = browserOptions(
  process.argv.slice(2),
  {
    'test-built': { type: 'boolean' },
  },
)
const [reference] = positionals
if (positionals.length > 1 || (maxGrowth !== undefined && !reference))
  throw new Error(
    'Usage: smoke [--test-built] [[--max-growth-percent N] reference-dist]',
  )
const { name, exports: entries } = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
)
const paths = Object.keys(entries)
  .filter((entry) => entry !== './package.json')
  .map((entry) => name + entry.slice(1))

const TYPESCRIPT = {
  'typescript-5': '^5.9.3',
  'typescript-6': '^6.0.0',
  'typescript-7': '^7.1.2',
}

const log = (message) => console.log(`[smoke] ${message}`)
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fec-smoke-'))
const inWork = (file) => path.join(work, file)

function run(command, args, cwd = work) {
  try {
    return execFileSync(command, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    throw new Error(
      `${command} ${args.join(' ')}\n${error.stdout ?? ''}${error.stderr ?? ''}`,
    )
  }
}

function install() {
  const answer = JSON.parse(
    run('npm', ['pack', '--json', '--pack-destination', work], ROOT),
  )
  const [info] = Array.isArray(answer) ? answer : Object.values(answer)
  const files = info.files.map((file) => file.path)
  for (const needed of ['LICENSE', 'README.md', 'CHANGELOG.md']) {
    if (!files.includes(needed)) throw new Error(`There is no ${needed} in it`)
  }
  const extra = files.filter((file) => /^src\/|__tests__/.test(file))
  if (extra.length > 0) throw new Error(`It ships ${extra.join(', ')}`)
  log(
    `${files.length} files, ${info.size} bytes packed, ${info.unpackedSize} unpacked`,
  )

  fs.writeFileSync(
    inWork('package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { [name]: `file:${inWork(info.filename)}` },
      devDependencies: {
        esbuild: '0.28.2',
        ...Object.fromEntries(
          Object.entries(TYPESCRIPT).map(([alias, range]) => [
            alias,
            `npm:typescript@${range}`,
          ]),
        ),
      },
    }),
  )
  run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'])
}

function load() {
  fs.writeFileSync(
    inWork('load.mjs'),
    `import assert from 'node:assert/strict'
const root = new URL('./node_modules/${name}/', import.meta.url)
const entries = ${JSON.stringify(entries)}
for (const path of ${JSON.stringify(paths)}) {
  const entry = entries['.' + path.slice(${name.length})]
  const actual = await import(path)
  assert.equal(import.meta.resolve(path), new URL(entry.node, root).href)
  const original = await import(new URL(entry.default, root))
  const keys = Object.keys(actual)
  assert.deepEqual(keys, Object.keys(original), path)
  for (const key of keys) {
    assert.equal(typeof actual[key], typeof original[key], path + ' ' + key)
    if (typeof original[key] !== 'function') continue
    assert.equal(actual[key].name, original[key].name, path + ' ' + key)
    assert.equal(actual[key].length, original[key].length, path + ' ' + key)
  }
  if (keys.length === 0 && !path.endsWith('/format')) {
    throw new Error(path + ' has nothing in it')
  }
}
`,
  )
  run('node', ['load.mjs'])
  log(`${paths.length} entry points load in Node ${process.version}`)
}

/** Hyperliquid with one market, on a network that is a few lines of code. */
function stream() {
  fs.writeFileSync(
    inWork('stream.mjs'),
    `import assert from 'node:assert/strict'
import { createExchange } from '${name}'
import { hyperliquid } from '${name}/hyperliquid'

const list = { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] }
const book = {
  coin: 'BTC',
  time: 1,
  levels: [[{ px: '60000', sz: '2' }], [{ px: '60001', sz: '1' }]],
}

const exchange = createExchange(hyperliquid, {
  network: {
    fetch: async () => Response.json(list),
    connect: async (_, { onMessage }) => ({
      send: (text) => {
        if (JSON.parse(text).method !== 'subscribe') return
        onMessage(JSON.stringify({ channel: 'l2', data: { s: book } }))
      },
      close: () => {},
    }),
  },
})

const timer = setTimeout(() => assert.fail('No book came'), 5_000)
const stop = exchange.watchBook({ base: 'BTC', quote: 'USDC' }, (heard) => {
  assert.deepEqual(heard.bids, [[60000, 2]])
  assert.deepEqual(heard.asks, [[60001, 1]])
  clearTimeout(timer)
  stop()
  exchange.close()
})
`,
  )
  run('node', ['stream.mjs'])
  log('A book arrives in Node')
}

// Use the release budget for the built-in OKX checks. Pin esbuild in
// the consumer project so a change of minifier does not move the goalposts.
const sizesIn023 = {
  okxPrices: [55132, 21215, 19232],
  okx: [100385, 38602, 34665],
}

function bundle() {
  const { buildSync } = createRequire(inWork('package.json'))('esbuild')
  function measure(contents, alias) {
    const { outputFiles, metafile } = buildSync({
      absWorkingDir: work,
      stdin: { contents, resolveDir: work },
      platform: 'browser',
      format: 'esm',
      bundle: true,
      minify: true,
      metafile: true,
      write: false,
      alias,
    })
    const bytes = outputFiles[0].contents
    const sizes = sizesOf(bytes)
    const included = Object.entries(Object.values(metafile.outputs)[0].inputs)
      .filter(([, value]) => value.bytesInOutput > 0)
      .map(([source]) => source)
    return { sizes, included }
  }

  // With a second checkout's dist directory, build the same pages against
  // both releases. A normal smoke run checks the representative imports.
  // An explicit reference without a percentage still requires shrinkage.
  const budget = reference ? maxGrowth : 10
  if (budget !== undefined)
    log(`Each browser size may grow by at most ${budget}%.`)
  // Only compare like for like. Adding a new exchange should not make
  // the old package fail to resolve an import it never offered.
  const manifest = reference && path.resolve(reference, '..', 'package.json')
  const earlier =
    manifest && fs.existsSync(manifest)
      ? JSON.parse(fs.readFileSync(manifest, 'utf8')).exports
      : undefined
  const shared = earlier
    ? Object.fromEntries(
        Object.entries(earlier).filter(([key]) => entries[key]?.default),
      )
    : entries
  const aliases =
    reference &&
    Object.fromEntries(
      Object.entries(shared)
        .filter(([, entry]) => entry.default)
        .map(([key, entry]) => [
          name + key.slice(1),
          path.resolve(reference, path.relative('./dist', entry.default)),
        ]),
    )
  if (aliases && !aliases[name])
    throw new Error('The reference has no root import')
  const failures = []
  function check(label, code, prices = false, reader = false) {
    const { sizes, included } = measure(code)
    const previous = aliases && !reader && measure(code, aliases).sizes
    const [minified, gzip, brotli] = sizes
    const change = previous ? ` (previously ${previous.join(', ')})` : ''
    log(
      `${label} uses ${minified} bytes minified, ${gzip} with gzip and ${brotli} with Brotli${change}`,
    )

    for (const limit of [sizesIn023[label], previous]) {
      if (limit && !fitsBudget(sizes, limit, budget)) {
        failures.push(label)
        break
      }
    }
    // Check the installed JavaScript as well as the TypeScript in prices-only.test.
    if (prices) {
      const accounts =
        /core\/(account|connect|encoding|hmac|node-hmac|later|names|order|order-keeper)\.js$|@noble\//
      const live = /core\/(session|socket|pool|wake|traded|asked)\.js$/
      const extra = included.filter(
        (source) => accounts.test(source) || (reader && live.test(source)),
      )
      if (extra.length)
        throw new Error(label + ' still includes ' + extra.join(', '))
    }
  }
  const pages = [...browserPages(name, shared)]
  for (const { symbol, page } of pages) {
    if (symbol === 'okx')
      check('okxReader', page('okxPrices', 'createMarketReader'), true, true)
    if (reference || symbol === 'okx')
      check(symbol + 'Prices', page(symbol + 'Prices'), true)
    if (reference || symbol === 'okx' || symbol === 'hyperliquid')
      check(symbol, page(symbol))
  }
  if (maxGrowth !== undefined) {
    for (const prices of [true, false]) {
      const code = pages
        .map(({ symbol, page }, i) =>
          page(prices ? symbol + 'Prices' : symbol, 'createExchange', i === 0),
        )
        .join('\n')
      check(prices ? 'full prices' : 'full trading', code, prices)
    }
  }
  check(
    'all',
    (aliases ? Object.keys(aliases) : paths)
      .map(
        (entry, at) =>
          `import * as e${at} from '${entry}'\nconsole.log(e${at})`,
      )
      .join('\n'),
  )
  if (failures.length)
    throw new Error(
      (budget === undefined
        ? 'One or more measurements failed to shrink for '
        : `Browser sizes exceeded the ${budget}% growth limit for `) +
        failures.join(', '),
    )
}

/** An example that goes on from the first one, with what it takes from there. */
function whole(code) {
  const lacks = (word, made) => code.includes(word) && !code.includes(made)
  return [
    lacks('createExchange', 'import { createExchange }') ||
    lacks('exchange.', 'const exchange')
      ? `import { createExchange } from '${name}'`
      : '',
    lacks('okx', 'import { okx }') || lacks('exchange.', 'const exchange')
      ? `import { okx } from '${name}/okx'`
      : '',
    lacks('exchange.', 'const exchange')
      ? 'const exchange = createExchange(okx)'
      : '',
    code,
    'export {}',
  ].join('\n')
}

function readTypes() {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  const examples = [...readme.matchAll(/```ts\n([\s\S]*?)```/g)].map(
    ([, code]) => code,
  )
  if (examples.length === 0) throw new Error('The README has no examples')
  examples.forEach((code, at) =>
    fs.writeFileSync(inWork(`example-${at}.ts`), whole(code)),
  )
  fs.writeFileSync(
    inWork('all.ts'),
    paths.map((entry, at) => `export * as e${at} from '${entry}'`).join('\n'),
  )
  for (const moduleResolution of ['nodenext', 'bundler']) {
    fs.writeFileSync(
      inWork(`tsconfig.${moduleResolution}.json`),
      JSON.stringify({
        compilerOptions: {
          target: 'es2022',
          module: moduleResolution === 'bundler' ? 'esnext' : 'nodenext',
          moduleResolution,
          lib: ['es2022', 'dom', 'dom.iterable'],
          types: [],
          strict: true,
          noEmit: true,
          skipLibCheck: false,
        },
        files: ['all.ts', ...examples.map((_, at) => `example-${at}.ts`)],
      }),
    )
    for (const alias of Object.keys(TYPESCRIPT)) {
      const home = inWork(`node_modules/${alias}`)
      const { bin } = JSON.parse(
        fs.readFileSync(path.join(home, 'package.json'), 'utf8'),
      )
      run('node', [
        path.join(home, bin.tsc),
        '--project',
        `tsconfig.${moduleResolution}.json`,
      ])
    }
  }
  log(
    `Its types and ${examples.length} examples hold in ${Object.keys(TYPESCRIPT).join(', ')}`,
  )
}

/** Only the tests come from the checkout. Their relative imports must land
 * on the JavaScript that left the build, including the code inside the core. */
function testBuilt() {
  const installed = inWork(path.join('node_modules', name))
  const cwd = inWork('tests')
  fs.cpSync(path.join(installed, 'dist'), path.join(cwd, 'src'), {
    recursive: true,
    filter: (file) => !file.endsWith('.d.ts'),
  })
  // Let the package's private imports and the tests' relative imports
  // resolve to the very same modules, including their key state.
  fs.mkdirSync(path.join(cwd, 'dist'))
  fs.symlinkSync(
    path.join(cwd, 'src/core'),
    path.join(cwd, 'dist/core'),
    'junction',
  )
  for (const file of ['package.json', 'README.md'])
    fs.copyFileSync(path.join(installed, file), path.join(cwd, file))
  for (const dir of ['src/__tests__', 'scripts/nightly'])
    fs.cpSync(path.join(ROOT, dir), path.join(cwd, dir), { recursive: true })
  log('Testing the installed JavaScript')
  execFileSync('bun', ['test', '--parallel', '--reporter=dots'], {
    cwd,
    stdio: 'inherit',
  })
}

try {
  install()
  load()
  await checkSigners(inWork(path.join('node_modules', name, 'dist')))
  log('The Node signer matches the portable signer')
  stream()
  bundle()
  readTypes()
  if (values['test-built']) testBuilt()
  fs.rmSync(work, { recursive: true, force: true })
} catch (error) {
  console.error(`[smoke] failed in ${work}\n${error.message}`)
  process.exit(1)
}
