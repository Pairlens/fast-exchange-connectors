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

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { brotliCompressSync } from 'node:zlib'

const ROOT = path.resolve(import.meta.dirname, '..')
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
        esbuild: '^0.28.0',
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
    `for (const path of ${JSON.stringify(paths)}) {
  if (Object.keys(await import(path)).length === 0 && !path.endsWith('/format')) {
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

function bundle() {
  for (const [file, code] of Object.entries({
    'okx-reads.js': `import { createMarketReader } from '${name}'
import { okxPrices } from '${name}/okx'
console.log(createMarketReader(okxPrices))`,
    'okx-prices.js': `import { createExchange } from '${name}'
import { okxPrices } from '${name}/okx'
console.log(createExchange(okxPrices))`,
    'okx.js': `import { createExchange } from '${name}'
import { okx } from '${name}/okx'
console.log(createExchange(okx))`,
    'one.js': `import { createExchange } from '${name}'
import { hyperliquid } from '${name}/hyperliquid'
console.log(createExchange(hyperliquid))`,
    'all.js': paths
      .map(
        (entry, at) =>
          `import * as e${at} from '${entry}'\nconsole.log(e${at})`,
      )
      .join('\n'),
  })) {
    fs.writeFileSync(inWork(file), code)
    const out = inWork(`bundled-${file}`)
    run('npx', [
      'esbuild',
      file,
      '--bundle',
      '--minify',
      '--format=esm',
      '--platform=browser',
      `--outfile=${out}`,
      '--metafile=meta.json',
    ])
    const bytes = fs.readFileSync(out)
    log(
      `${file} has ${bytes.length} bytes minified and ${brotliCompressSync(bytes).length} with Brotli`,
    )
    // Check the installed JavaScript as well as the TypeScript in prices-only.test.
    const { outputs } = JSON.parse(fs.readFileSync(inWork('meta.json'), 'utf8'))
    const included = Object.entries(Object.values(outputs)[0].inputs)
      .filter(([, value]) => value.bytesInOutput > 0)
      .map(([source]) => source)
    const accounts =
      /core\/(account|connect|later|order|order-keeper)\.js$|@noble\//
    const live = /core\/(session|pool|wake|traded|asked)\.js$/
    if (file === 'okx-reads.js' || file === 'okx-prices.js') {
      const extra = included.filter(
        (source) =>
          accounts.test(source) ||
          (file === 'okx-reads.js' && live.test(source)),
      )
      if (extra.length)
        throw new Error(`${file} still includes ${extra.join(', ')}`)
    }
  }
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

try {
  install()
  load()
  stream()
  bundle()
  readTypes()
  fs.rmSync(work, { recursive: true, force: true })
} catch (error) {
  console.error(`[smoke] failed in ${work}\n${error.message}`)
  process.exit(1)
}
