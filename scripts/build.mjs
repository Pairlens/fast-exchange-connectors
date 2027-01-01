// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
// Builds `dist`: one JavaScript module for each source file, and every
// declaration reachable from the public entry points. A bundler picks just
// the exchanges an app uses. They all share one copy of the core.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { minify_sync } from 'terser'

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
  // Keep the documentation on the declarations. Emit readable JS without a
  // second copy of those comments. The pure calls let bundlers drop accounts.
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
        return `${keyword}${gap}${quote}${at ?? spec}.js${quote}`
      })
    }
    // Fold constants and remove dead branches within each module. Keep
    // names, separate statements and the hints that let a page drop accounts.
    if (file.endsWith('.js')) {
      const result = minify_sync(code, {
        module: true,
        ecma: 2022,
        mangle: false,
        compress: {
          passes: 3,
          inline: false,
          reduce_funcs: false,
          pure_getters: false,
          sequences: false,
          join_vars: false,
          conditionals: false,
        },
        format: {
          beautify: true,
          indent_level: 2,
          preserve_annotations: true,
          comments: /Copyright|SPDX-License/,
        },
      })
      code = result.code + '\n'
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
completeImports()
