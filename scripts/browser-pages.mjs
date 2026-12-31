// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { brotliCompressSync, gzipSync } from 'node:zlib'

export function sizesOf(bytes) {
  return [
    bytes.length,
    gzipSync(bytes).length,
    brotliCompressSync(bytes).length,
  ]
}

// Use the same entry points and page code with each browser bundler.
export function* browserPages(name, entries) {
  for (const [key, entry] of Object.entries(entries)) {
    if (
      !entry.default?.startsWith('./dist/exchanges/') ||
      key.endsWith('-hosts')
    )
      continue
    const symbol = key
      .slice(2)
      .replace(/-(\w)/g, (_, letter) => letter.toUpperCase())
    const page = (file, factory = 'createExchange') =>
      `import { ${factory} } from '${name}'
import { ${file} } from '${name + key.slice(1)}'
console.log(${factory}(${file}))`
    yield { symbol, page }
  }
}
