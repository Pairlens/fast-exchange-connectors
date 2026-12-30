// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Sends what is wrong to a phone.
 *
 *   bun scripts/nightly/tell.ts           what report.json in NIGHTLY_OUT says
 *   bun scripts/nightly/tell.ts --test    that nothing is wrong, to see it arrive
 *
 * ALERT_PUSH_URL is a topic at ntfy, and whoever knows it can read along. So
 * neither this nor an error may ever say it.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { short } from './report'

type Message = { title: string; tag: string; body: string }

const file = join(process.env.NIGHTLY_OUT || 'nightly-out', 'report.json')

function message(): Message {
  if (process.argv.includes('--test')) {
    return {
      title: 'test of the nightly alert',
      tag: 'white_check_mark',
      body: 'Nothing is wrong. When the nightly run finds a problem, it arrives here.',
    }
  }
  const tag = 'rotating_light'
  // It broke before it had anything to say. That must not pass for a quiet night.
  if (!existsSync(file)) {
    return {
      title: 'the run did not finish',
      tag,
      body: 'Nobody knows why yet.',
    }
  }
  const { title, wrong } = JSON.parse(readFileSync(file, 'utf8'))
  return { title, tag, body: short(wrong) }
}

const url = process.env.ALERT_PUSH_URL
if (!url) {
  // Not set up yet, which is no fault of the night.
  console.log(
    '::warning::There is no ALERT_PUSH_URL secret, so nobody was told.',
  )
  process.exit(process.argv.includes('--test') ? 1 : 0)
}

const { title, tag, body } = message()
const answer = await fetch(url, {
  method: 'POST',
  headers: {
    Title: `Exchange connectors: ${title}`,
    Tags: tag,
    ...(process.env.RUN_URL ? { Click: process.env.RUN_URL } : {}),
  },
  body,
  signal: AbortSignal.timeout(15_000),
  // The error of a fetch names the address.
}).catch(() => null)
if (!answer?.ok) {
  console.log(
    `::error::The push was not sent (${answer?.status ?? 'no answer'}).`,
  )
  process.exit(1)
}
console.log('Sent.')
