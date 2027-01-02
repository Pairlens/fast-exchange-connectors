// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Node loads the whole static import graph of a venue. Group those modules
// at publish time. Browser bundlers still see the individual modules, so a
// page can drop accounts, streaming or the exchanges it does not use.
const banner =
  '// Copyright (c) 2026 Juan Ignacio Molina Estrada\n// SPDX-License-Identifier: MIT'

// Reuse the specialist signing modules. They already load their own key and
// wallet helpers. Keep the order validation and error classes in one graph.
const shared = [
  'bitfinex-account',
  'coinbase-account',
  'hyperliquid-account',
  'kalshi-account',
  'polymarket-wallet',
  'upbit-account',
]

export async function buildNode(exports) {
  const out = path.resolve('dist/node')
  const source = path.resolve('dist/entries')
  const entries = []
  for (const item of Object.values(exports)) {
    if (!item.default) continue
    const from = path.resolve(item.default)
    const file = path.relative('dist', from)
    if (path.resolve(item.node) !== path.join(out, file))
      throw new Error('Unexpected Node entry for ' + file)
    const entry = path.join(source, file)
    const spec = JSON.stringify(
      path.relative(path.dirname(entry), from).split(path.sep).join('/'),
    )
    let text = banner + '\nexport * from ' + spec + '\n'
    // Preserve the names of public constructors and functions, including
    // aliases, without keeping the names of every private helper.
    for (const [key, value] of Object.entries(
      await import(pathToFileURL(from)),
    )) {
      if (typeof value !== 'function') continue
      text += `import { ${key} } from ${spec}
Object.defineProperty(${key}, "name", {value: ${JSON.stringify(value.name)}})
`
    }
    fs.mkdirSync(path.dirname(entry), { recursive: true })
    fs.writeFileSync(entry, text)
    entries.push(entry)
  }
  execFileSync(
    'bun',
    [
      'build',
      '--root=' + source,
      '--outdir=' + out,
      '--target=node',
      '--external=@noble/*',
      '--splitting',
      '--chunk-naming=[hash].[ext]',
      '--minify',
      ...shared.map((x) => '--external=./dist/exchanges/' + x + '.js'),
      '--banner=' + banner,
      ...entries,
    ],
    { stdio: ['ignore', 'ignore', 2] },
  )
  fs.rmSync(source, { recursive: true })
  // The generated chunks contain only relative imports and external
  // dependencies. They need no runtime choice of signing implementation.
  fs.writeFileSync(path.join(out, 'package.json'), '{"type":"module"}\n')
  for (const file of shared) {
    const to = path.join(out, 'exchanges', file + '.js')
    fs.writeFileSync(
      to,
      banner + '\nexport * from "../../exchanges/' + file + '.js"\n',
      { flag: 'wx' },
    )
  }
}
