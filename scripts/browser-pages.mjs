// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import { parseArgs } from 'node:util'
import { brotliCompressSync, gzipSync } from 'node:zlib'

export function sizesOf(bytes) {
  return [
    bytes.length,
    gzipSync(bytes).length,
    brotliCompressSync(bytes).length,
  ]
}

// Strict shrinkage stays the default. An explicit percentage sets an inclusive
// ceiling for each representation separately, with no rounding up to a byte.
export function browserOptions(args, options = {}) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { ...options, 'max-growth-percent': { type: 'string' } },
  })
  const value = values['max-growth-percent']
  const maxGrowth = value === undefined ? undefined : Number(value)
  if (
    value !== undefined &&
    (!/^\d+$/.test(value) || !Number.isSafeInteger(maxGrowth))
  )
    throw new Error('--max-growth-percent expects a nonnegative whole number.')
  return { values, positionals, maxGrowth }
}

export function fitsBudget(sizes, previous, maxGrowth) {
  return (
    sizes.length === 3 &&
    previous.length === 3 &&
    sizes.every(
      (bytes, i) =>
        bytes > 0 &&
        (maxGrowth === undefined
          ? bytes < previous[i]
          : bytes * 100 <= previous[i] * (100 + maxGrowth)),
    )
  )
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
    const page = (file, factory = 'createExchange', importFactory = true) => {
      const imports = importFactory
        ? `import { ${factory} } from '${name}'`
        : ''
      return `${imports}
import { ${file} } from '${name + key.slice(1)}'
console.log(${factory}(${file}))`
    }
    yield { symbol, page }
  }
}
