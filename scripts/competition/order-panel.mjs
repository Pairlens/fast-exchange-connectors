// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
export const clients = [
  'branch',
  'ccxt',
  'sdk',
  'sdk-node-hmac',
  'official',
  'api-node',
  'ygcc',
]

// Two full rotations put every client in every position twice per job.
// Three starting positions still give four launches each in a full run.
export const warmups = (quick) => (quick ? 1 : 4)
export const rounds = (quick) => (quick ? 1 : 2 * clients.length)
export const first = (run, quick) =>
  (warmups(quick) + 2 * (run % 3)) % clients.length

// REST CPU comparisons use a different schedule. With four clients, each
// occupies each position once and follows every other client once per cycle.
const standard = {
  labels: ['main', 'branch', 'ccxt'],
  order: ['012', '120', '201', '210', '021', '102'],
}
const signed = {
  labels: [...standard.labels, 'ygcc'],
  order: ['0132', '1203', '2310', '3021'],
}
export function cpuPanel(venue, task) {
  return venue === 'binance' && ['market', 'limit', 'cancel'].includes(task)
    ? signed
    : standard
}
