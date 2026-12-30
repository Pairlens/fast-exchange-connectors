// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** What the README's table says of an exchange is what its file says. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import { exports as entries } from '../../package.json'
import type { ExchangeFile } from '../format'

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
const KINDS = { spot: 'coins', perp: 'perpetuals', outcome: 'questions' }

const LIVE = { region: null, paper: false, broker: null }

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
      typeof value === 'object' && value !== null && 'account' in value,
  )

function inPage({ needsApp, account }: ExchangeFile) {
  if (needsApp) return needsApp === true ? 'nothing' : 'live prices'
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
    for (const file of all) {
      expect(inPage(file)).toBe(row.page)
      expect(row.practice).toMatch(onPaper(file))
    }
  })
})
