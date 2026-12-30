// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Looks at every real exchange, all of them at once.
 *
 *   bun run nightly                      every exchange, about two minutes
 *   bun run nightly okx kraken           only these
 *
 * Whatever failed is looked at again five minutes later, and only that. An
 * exchange that hiccups is no reason to wake anybody.
 *
 * Writes `report.json` and `report.md` into the folder NIGHTLY_OUT, and ends
 * with 1 when something is wrong. SECOND_LOOK_MS is the wait before the second
 * look.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { look } from './look'
import { report } from './report'
import { ROWS } from './rows'
import type { Looked } from './look'
import type { Row } from './rows'

const SECOND_LOOK_MS = Number(process.env.SECOND_LOOK_MS || 5 * 60_000)

const isWrong = ({ found }: Looked) =>
  found.length === 0 || found.some(({ is }) => is === 'wrong')

const lookAt = (rows: Array<Row>): Promise<Array<Looked>> =>
  Promise.all(
    rows.map(async (row) => {
      const looked = await look(row)
      console.log(`${isWrong(looked) ? 'x' : '.'} ${looked.name}`)
      for (const { check, is, why } of looked.found) {
        if (is !== 'right') console.log(`    ${is}, ${check}: ${why}`)
      }
      return looked
    }),
  )

const names = process.argv.slice(2)
const strangers = names.filter((name) => !ROWS.some((row) => row.name === name))
if (strangers.length > 0) {
  // A run that shrinks to nothing because of a typo would pass.
  throw new Error(
    `Nobody is called ${strangers.join(', ')}. There is ${ROWS.map(({ name }) => name).join(', ')}`,
  )
}

const rows =
  names.length > 0 ? ROWS.filter(({ name }) => names.includes(name)) : ROWS
let looked = await lookAt(rows)
const again = rows.filter((_, i) => isWrong(looked[i]))
if (again.length > 0) {
  console.log(
    `\nLooking again in ${Math.round(SECOND_LOOK_MS / 1000)} seconds at ${again.map(({ name }) => name).join(', ')}\n`,
  )
  await Bun.sleep(SECOND_LOOK_MS)
  const second = await lookAt(again)
  looked = looked.map(
    (first) => second.find(({ name }) => name === first.name) ?? first,
  )
}

const { ok, title, wrong, text } = report(looked)
const out = process.env.NIGHTLY_OUT || 'nightly-out'
mkdirSync(out, { recursive: true })
writeFileSync(
  join(out, 'report.json'),
  JSON.stringify({ title, wrong, looked }),
)
writeFileSync(join(out, 'report.md'), text)
console.log(`\n${text}`)
// Something may still hold a line open.
process.exit(ok ? 0 : 1)
