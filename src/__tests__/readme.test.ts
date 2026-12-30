// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** What the README's table says of an exchange is what its file says. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import { exports as entries } from '../../package.json'
import type { ExchangeFile } from '../format'

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
const KINDS = { spot: 'coins', perp: 'perpetuals', outcome: 'questions' }

const LIVE = { region: null, paper: false }

const rows = readme
  .slice(readme.indexOf('## Exchanges'), readme.indexOf('## Everything'))
  .split('\n')
  .filter((line) => /^\|.*`[a-z]/.test(line))
  .slice(1)
  .map((line) => line.split('|').map((cell) => cell.trim()))
  .map(([, , , imports, markets, page, practice]) => ({
    imports: [...imports.matchAll(/`([^`]+)`/g)].map(([, path]) => path),
    markets,
    page: page.replace(/ \[\d\]$/, ''),
    practice,
  }))

const files = async (path: string): Promise<Array<ExchangeFile>> =>
  Object.values(await import(`../exchanges/${path}`)).filter(
    (value): value is ExchangeFile =>
      typeof value === 'object' && value !== null && 'rest' in value,
  )

/**
 * They let a page read no answer, and still stream to it: a browser asks nobody
 * whether it may listen to a socket. Tried in Chromium on 30 December 2026.
 */
const STREAMS_TO_PAGES = ['bitfinex', 'kraken-futures', 'kucoin', 'mexc']

function inPage({ needsApp, account }: ExchangeFile, path: string) {
  if (needsApp)
    return STREAMS_TO_PAGES.includes(path) ? 'live prices' : 'nothing'
  return account?.needsApp?.(LIVE) ? 'prices' : 'prices and accounts'
}

function onPaper({ rest, account }: ExchangeFile) {
  if (rest({ ...LIVE, paper: true }) === null) return /^not possible$/
  return account?.tryOut ? /^looks an order over/ : /^(its|a) /
}

describe('The table of exchanges', () => {
  it('has all of them', () => {
    const paths = Object.keys(entries)
      .map((path) => path.slice(2))
      .filter((path) => !/^$|^core|^format$|^package|^upbit-hosts$/.test(path))
    expect(rows.flatMap(({ imports }) => imports).sort()).toEqual(paths.sort())
  })

  it.each(rows)('is right about $imports', async (row) => {
    const all = (await Promise.all(row.imports.map(files))).flat()
    expect(all).toHaveLength(row.imports.length)
    expect(
      [...new Set(all.flatMap(({ kinds }) => kinds))]
        .map((kind) => KINDS[kind])
        .join(', '),
    ).toBe(row.markets)
    for (const [at, file] of all.entries()) {
      expect(inPage(file, row.imports[at])).toBe(row.page)
      expect(row.practice).toMatch(onPaper(file))
    }
  })
})
