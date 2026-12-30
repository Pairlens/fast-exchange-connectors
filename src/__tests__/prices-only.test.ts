// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** An app that places no orders carries none of the code for them. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createExchange } from '../core/exchange'
import { isExchangeError } from '../errors'
import { EVERY } from './every-exchange'
import type { ExchangeFile, PriceFile } from '../format'

const src = join(import.meta.dir, '..')

/** What an account needs, and nobody else. */
const FOR_ACCOUNTS =
  /core\/(account|connect|later|order|order-keeper)\.ts$|@noble\//

const names = EVERY.map(({ file }) => ({
  id: file.id,
  name: file.id.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()),
}))

let folder = ''
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'prices-only-'))
})
afterAll(() => rm(folder, { recursive: true }))

/** The files that end up in the bundle of a page with this one exchange. */
async function carried(id: string, name: string): Promise<Array<string>> {
  const page = join(folder, `${name}.ts`)
  await writeFile(
    page,
    `import { createExchange } from ${JSON.stringify(join(src, 'index.ts'))}
     import { ${name} } from ${JSON.stringify(join(src, 'exchanges', `${id}.ts`))}
     globalThis.exchange = createExchange(${name})`,
  )
  const { metafile } = await Bun.build({
    entrypoints: [page],
    target: 'browser',
    minify: true,
    metafile: true,
  })
  return Object.values(metafile!.outputs).flatMap(({ inputs }) =>
    Object.entries(inputs)
      .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
      .map(([path]) => path),
  )
}

describe('Prices without orders', () => {
  it.each(names)('are to be had at $id', async ({ id, name }) => {
    const all: Record<string, unknown> = await import(`../exchanges/${id}`)
    const whole = all[name] as ExchangeFile
    const prices = all[`${name}Prices`] as PriceFile
    expect(Object.keys(all).sort()).toContain(`${name}Prices`)
    expect(prices.account).toBeUndefined()
    // Nothing else about them is different.
    const { account, sockets, atPractice, ...rest } = whole
    expect(account).toBeDefined()
    for (const key of Object.keys(rest) as Array<keyof typeof rest>) {
      expect(prices[key]).toBe(rest[key] as any)
    }

    const exchange = createExchange(prices)
    try {
      expect(exchange.has.connect).toBe(false)
      let error: unknown
      try {
        exchange.connect({ key: {} })
      } catch (thrown) {
        error = thrown
      }
      expect(isExchangeError(error) && error.kind).toBe('refused')
      expect(String(error)).toContain('takes no orders from here')
    } finally {
      exchange.close()
    }
  })

  it.each(names)('come without that code at $id', async ({ id, name }) => {
    const files = await carried(id, `${name}Prices`)
    expect(files.some((path) => path.endsWith('core/exchange.ts'))).toBe(true)
    expect(files.filter((path) => FOR_ACCOUNTS.test(path))).toEqual([])
  })

  it('is about code that is there when somebody trades', async () => {
    const files = await carried('okx', 'okx')
    expect(
      files.filter((path) => FOR_ACCOUNTS.test(path)).length,
    ).toBeGreaterThan(5)
  })
})
