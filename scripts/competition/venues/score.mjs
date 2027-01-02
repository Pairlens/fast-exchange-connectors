// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const files = process.argv.slice(2)
const clients = ['pairlens', 'ccxt', 'ygcc']
const venues = ['bybit', 'okx']
const jobs = ['market', 'limit', 'cancel']
const runs = [0, 1, 2]
const launch = new Map()
const median = (xs) => {
  const values = [...xs].sort((a, b) => a - b)
  const half = Math.floor(values.length / 2)
  return values.length % 2
    ? values[half]
    : (values[half - 1] + values[half]) / 2
}
function times(values) {
  values.sort((a, b) => a - b)
  const rank = (p) => values[Math.ceil((p * values.length) / 100) - 1]
  return [median(values), rank(95), rank(99)]
}

function score(file) {
  const [header, ...lines] = readFileSync(file, 'utf8').trimEnd().split(/\r?\n/)
  assert.equal(
    header,
    'venue,run,job,client,round,position,index,dispatch_us,done_us,block_cpu_us',
  )
  const [venue, run] = lines[0].split(',')
  assert.ok(venues.includes(venue) && runs.map(String).includes(run))
  const key = venue + run
  assert.ok(!launch.has(key), 'Repeated launch ' + key)
  const result = {}
  let next = 0
  for (const job of jobs) {
    const data = Object.fromEntries(
      clients.map((c) => [c, { dispatch: [], done: [], cpu: [] }]),
    )
    for (let round = 0; round < 12; round++) {
      for (let pos = 0; pos < 3; pos++) {
        const client = clients[(Number(run) + round + pos) % 3]
        const row = data[client]
        for (let i = 0; i < 200; i++) {
          const fields = lines[next++].split(',')
          assert.equal(fields.length, 10)
          assert.equal(
            fields.slice(0, 7).join(','),
            [venue, run, job, client, round, pos, i].join(','),
          )
          const [dispatch, done, cpu] = fields.slice(7)
          assert.match(dispatch, /^\d+\.\d{3}$/)
          assert.match(done, /^\d+\.\d{3}$/)
          assert.ok(
            +dispatch > 0 && +done >= +dispatch && Number.isFinite(+done),
          )
          row.dispatch.push(+dispatch)
          row.done.push(+done)
          if (i === 0) {
            assert.ok(Number.isSafeInteger(+cpu) && +cpu > 0)
            row.cpu.push(+cpu / 200)
          } else assert.equal(cpu, '')
        }
      }
    }
    for (const [client, samples] of Object.entries(data)) {
      result[job + client] = [
        ...times(samples.dispatch),
        ...times(samples.done),
        median(samples.cpu),
      ]
    }
  }
  assert.equal(next, lines.length)
  launch.set(key, result)
}
assert.equal(files.length, 6, 'Supply three Bybit and three OKX files.')
for (const file of files) score(file)
console.log(
  'venue,job,client,run,dispatch_p50,dispatch_p95,dispatch_p99,done_p50,done_p95,done_p99,cpu_us',
)
for (const venue of venues) {
  for (const job of jobs) {
    for (const client of clients) {
      const samples = runs.map((run) => launch.get(venue + run)[job + client])
      const medians = samples[0].map((_, i) => median(samples.map((a) => a[i])))
      for (const [run, row] of [...samples, medians].entries()) {
        console.log(
          [
            venue,
            job,
            client,
            runs[run] ?? 'median',
            ...row.map((x) => +x.toFixed(5)),
          ].join(','),
        )
      }
    }
  }
}
