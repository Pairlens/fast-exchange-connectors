// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/** What the nightly run says when it is over. */

import { NOT_LOOKED_AT } from './rows'
import type { Found, Looked } from './look'

export type Report = {
  ok: boolean
  title: string
  /** One for each thing that is wrong. */
  wrong: Array<string>
  /** All of it, in Markdown. */
  text: string
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`

export function report(looked: ReadonlyArray<Looked>): Report {
  const lines = (is: Found['is']) =>
    looked.flatMap(({ name, found }) =>
      found
        .filter((each) => each.is === is)
        .map(({ check, why }) => `${name}, ${check}: ${why}`),
    )
  const wrong = lines('wrong')
  const quiet = lines('quiet')
  // Right because nothing was looked at is not right.
  const nothing = looked.filter(({ found }) => found.length === 0)
  wrong.push(...nothing.map(({ name }) => `${name}: nothing was looked at`))
  if (looked.length === 0) wrong.push('nothing was looked at')

  const checks = looked.reduce((sum, { found }) => sum + found.length, 0)
  const ok = wrong.length === 0
  const title = ok
    ? `all ${checks} checks passed`
    : `${count(wrong.length, 'check')} of ${checks} failed`

  const row = ({ name, found }: Looked) => {
    const of = (is: Found['is']) =>
      found.filter((each) => each.is === is).length || ''
    return `| ${name} | ${of('right')} | ${of('quiet')} | ${of('wrong')} |`
  }
  const list = (head: string, all: Array<string>) =>
    all.length > 0 ? [head, '', ...all.map((each) => `- ${each}`), ''] : []

  const text = [
    `**Nightly run: ${title}**`,
    '',
    ...list(
      'These failed twice, five minutes apart. That is a question and not yet a verdict: the exchange may be down, or may have changed something.',
      wrong,
    ),
    '| Exchange | Right | Quiet | Wrong |',
    '| --- | ---: | ---: | ---: |',
    ...looked.map(row),
    '',
    ...list(
      'Quiet means that the market gave nothing to look at, so nothing was proven:',
      quiet,
    ),
    ...list(
      'Not looked at:',
      Object.entries(NOT_LOOKED_AT).map(([id, why]) => `${id}: ${why}`),
    ),
  ].join('\n')
  return { ok, title, wrong, text }
}

/** How many of them fit a phone's notification before it is cut. */
const LINES = 6

/** The same for a phone. */
export function short(wrong: ReadonlyArray<string>): string {
  const shown = wrong
    .slice(0, LINES)
    .map((line) => (line.length > 140 ? `${line.slice(0, 137)}...` : line))
  const more = wrong.length - shown.length
  return [...shown, ...(more > 0 ? [`and ${more} more`] : [])].join('\n')
}
