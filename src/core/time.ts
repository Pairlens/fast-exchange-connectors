// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

export const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

// Consecutive requests usually differ only in the millisecond part.
// Share the UTC prefix across accounts. Never reuse the timestamp itself.
let second = NaN
let prefix = ''
export function isoTime(at: number): string {
  const ms = at - second
  if (ms >= 0 && ms < 1000 && Number.isInteger(ms) && at <= 8.64e15) {
    return prefix + (ms < 10 ? '00' : ms < 100 ? '0' : '') + ms + 'Z'
  }
  const time = new Date(at).toISOString()
  if (Number.isInteger(at)) {
    second = at - (((at % 1000) + 1000) % 1000)
    prefix = time.slice(0, -4)
  }
  return time
}
