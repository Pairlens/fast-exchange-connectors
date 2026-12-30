// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Whose app an order came through, for the programs exchanges have for that.
 *
 * It is nobody's until whoever uses the library says so. No file has a code of
 * its own in it, and there is no default to fall back on.
 */

import type { AccountFile } from '../format'
import type { Broker } from '../types'

/** For a program that is told one code and nothing else. */
export const oneCode: { fields: ReadonlyArray<'code'> } = { fields: ['code'] }

/** It goes into headers and names, so it is letters without a gap. */
const WHOLE = /^[!-~]+$/

/** What is wrong with it, as a sentence, and null when nothing is. */
export function brokerTrouble(
  name: string,
  rule: AccountFile['broker'],
  broker: Broker,
): string | null {
  if (!rule) {
    return `${name} documents no way to mark the orders of a broker, so it takes no broker`
  }
  const { fields } = rule
  const missing = fields.find(
    (field) => typeof broker[field] !== 'string' || broker[field] === '',
  )
  if (missing) return `A broker at ${name} needs its ${missing}`
  const odd = Object.keys(broker).find((field) => !fields.includes(field))
  if (odd) return `A broker at ${name} has no ${odd}`
  const broken = fields.find((field) => !WHOLE.test(broker[field]))
  if (broken) {
    return `The ${broken} of a broker is written without spaces or accents`
  }
  return rule.trouble?.(broker) ?? null
}
