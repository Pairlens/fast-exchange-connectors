// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Builds browser modules, split Node entries for each public import, and every
// declaration reachable from the public entry points. A bundler picks just
// the exchanges an app uses. They all share one copy of the core.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { minify_sync } from 'terser'
import { buildNode } from './build-node.mjs'

const require = createRequire(import.meta.url)
const DIST = 'dist'

// Progress goes to stderr, so that `npm pack --json`, which builds first, keeps
// a clean stdout.
const log = (message) => console.error(`[build] ${message}`)

// TypeScript 7 has no JavaScript API to build with and does not export its
// command line file, so that is found through package.json and run.
const TSC = path.join(
  path.dirname(require.resolve('typescript/package.json')),
  require('typescript/package.json').bin.tsc,
)

function compile() {
  const options = {
    noEmit: 'false',
    declaration: 'true',
    emitDeclarationOnly: 'true',
    stripInternal: 'true',
    outDir: DIST,
    rootDir: 'src',
  }
  const args = Object.entries(options).flatMap(([name, value]) => [
    `--${name}`,
    value,
  ])
  // It reports on stdout: see `log`.
  execFileSync(process.execPath, [TSC, '--project', 'tsconfig.json', ...args], {
    stdio: ['ignore', 2, 2],
  })
  // Keep documentation on declarations. The pure calls let browser
  // bundlers drop the account code from pages that only display prices.
  const sources = fs
    .readdirSync(DIST, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.d.ts'))
    .map((name) => path.join('src', name.replace(/\.d\.ts$/, '.ts')))
  execFileSync(
    'bun',
    [
      'build',
      '--no-bundle',
      '--emit-dce-annotations',
      '--target=browser',
      '--root=src',
      `--outdir=${DIST}`,
      '--banner=// Copyright (c) 2026 Juan Ignacio Molina Estrada\n// SPDX-License-Identifier: MIT',
      ...sources,
    ],
    { stdio: ['ignore', 'ignore', 2] },
  )
}

/** Every import that names a file of ours, in the code and in the types. */
const IMPORTS = [
  // import x from './y'   |   export * from './y'   |   import './y'
  /\b(from|import)(\s+)(['"])(\.[^'"]*)\3/g,
  // import('./y'), the types in declarations included
  /\b(import)(\s*\()(['"])(\.[^'"]*)\3/g,
]

/**
 * tsc leaves relative imports as they are in the source, without an extension.
 * Node needs the path of a file, so they are completed here, and the build
 * fails on one that leads nowhere.
 */
function completeImports() {
  // The package import map selects native signing on Node and noble elsewhere.
  const signing = path.resolve(DIST, 'core/hmac')
  const browser = path.join(DIST, 'core/browser-hmac.js')
  const lost = []
  const types = new Map()
  const files = fs
    .readdirSync(DIST, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(js|d\.ts)$/.test(name))
    .map((name) => path.join(DIST, name))
  for (const file of files) {
    const imports = []
    if (file.endsWith('.d.ts')) types.set(path.resolve(file), imports)
    let code = fs.readFileSync(file, 'utf8')
    // TypeScript copies some module introductions onto the first import.
    // These describe the implementation. Keep every comment on a declaration.
    if (file.endsWith('.d.ts'))
      code = code.replace(/^\/\*\*(?:[^*]|\*(?!\/))*\*\/\s*(?=import )/, '')
    for (const pattern of IMPORTS) {
      code = code.replace(pattern, (_, keyword, gap, quote, spec) => {
        const at = [spec, `${spec}/index`].find((each) => {
          const base = path.resolve(path.dirname(file), each)
          // A file with nothing but types has declarations only.
          return fs.existsSync(`${base}.js`) || fs.existsSync(`${base}.d.ts`)
        })
        if (at !== undefined)
          imports.push(path.resolve(path.dirname(file), at + '.d.ts'))
        else lost.push(`${file} -> ${spec}`)
        if (
          file.endsWith('.js') &&
          file !== browser &&
          at !== undefined &&
          path.resolve(path.dirname(file), at) === signing
        ) {
          return `${keyword}${gap}${quote}#hmac${quote}`
        }
        return `${keyword}${gap}${quote}${at ?? spec}.js${quote}`
      })
    }
    // Compact individual modules so the browser still gets to choose
    // exchanges. Leave exported names, class names and pure hints intact.
    if (file.endsWith('.js')) {
      const format = {
        preserve_annotations: true,
        comments: /Copyright|SPDX-License/,
      }
      const result = minify_sync(code, {
        module: true,
        ecma: 2022,
        mangle: { keep_classnames: true, module: false, toplevel: false },
        compress: {
          passes: 3,
          inline: false,
          reduce_funcs: false,
          pure_getters: false,
          sequences: false,
          conditionals: false,
        },
        format,
      })
      // The first pass keeps module bindings stable during compression.
      // Now shorten private names, leaving named imports alone so Terser
      // does not add an alias for every imported helper.
      const reserved = new Set()
      for (const [, list] of result.code.matchAll(/import\s*\{([^}]*)\}/g)) {
        for (const id of list.split(','))
          reserved.add(id.trim().split(' ').at(-1))
      }
      code =
        minify_sync(result.code, {
          module: true,
          ecma: 2022,
          compress: false,
          mangle: { keep_classnames: true, reserved: [...reserved] },
          format,
        }).code + '\n'
    }
    fs.writeFileSync(file, code)
  }
  if (lost.length > 0) {
    log(`imports that lead nowhere:\n  ${lost.join('\n  ')}`)
    process.exit(1)
  }
  // A private implementation often has no types in the public API.
  // Follow declaration imports, including re-exports and import() types.
  // The set also handles cycles. Leave all runtime modules in place.
  const needed = new Set()
  for (const entry of Object.values(require('../package.json').exports)) {
    if (entry.types) needed.add(path.resolve(entry.types))
  }
  for (const file of needed) {
    const imports = types.get(file)
    if (!imports) throw Error('Missing declaration for ' + file)
    for (const dependency of imports) needed.add(dependency)
  }
  for (const file of types.keys()) {
    if (!needed.has(file)) fs.unlinkSync(file)
  }
  log(`${files.length - types.size + needed.size} files in ${DIST}`)
}

fs.rmSync(DIST, { recursive: true, force: true })
compile()
fs.copyFileSync('platform/node-hmac.js', path.join(DIST, 'core/node-hmac.js'))
completeImports()
await buildNode(require('../package.json').exports)
