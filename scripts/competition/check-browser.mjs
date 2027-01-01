// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { verifyOrder } from './browser-order.mjs'
import { browserFiles, summarizeBrowser } from './browser.mjs'
import { sizesOf } from '../browser-pages.mjs'
import { checksums, score } from './score.mjs'
import { projects } from './install.mjs'

const sign = (text, encoding) =>
  createHmac('sha256', 'offline-example').update(text).digest(encoding)
test('The browser probe checks Binance order fields even when the signature matches', () => {
  const url = 'https://api.binance.com/api/v3/order'
  const message =
    'symbol=BTCUSDT&side=BUY&type=MARKET&quantity=0.012&newOrderRespType=RESULT&newClientOrderId=order123&timestamp=1798570800000'
  const submit = (text, tag = sign(text, 'hex')) =>
    verifyOrder('binance', url, {
      method: 'POST',
      headers: { 'X-MBX-APIKEY': 'offline' },
      body: text + '&signature=' + tag,
    })
  assert.equal(submit(message).orderId, 123)
  assert.throws(() => submit(message, 'a'.repeat(64)))
  assert.throws(() => submit(message.replace('0.012', '0.12')))
  assert.throws(() => submit(message + '&side=SELL'))
})

test('The browser probe checks OKX base size, signature and path', () => {
  const time = '2026-12-29T00:00:00.000Z'
  const path = '/api/v5/trade/order'
  const submit = (currency, tag, pathSent = path) => {
    const body = JSON.stringify({
      instId: 'BTC-USDT',
      tdMode: 'cash',
      side: 'buy',
      ordType: 'market',
      clOrdId: 'order123',
      sz: '0.012',
      tgtCcy: currency,
    })
    return verifyOrder('okx', 'https://www.okx.com' + pathSent, {
      method: 'POST',
      body,
      headers: {
        'OK-ACCESS-KEY': 'offline',
        'OK-ACCESS-PASSPHRASE': 'example',
        'OK-ACCESS-TIMESTAMP': time,
        'OK-ACCESS-SIGN':
          tag ?? sign(time + 'POST' + pathSent + body, 'base64'),
      },
    })
  }
  assert.equal(submit('base_ccy').data[0].ordId, '123')
  assert.throws(() => submit('quote_ccy'))
  assert.throws(() => submit('base_ccy', 'invalid'))
  assert.throws(() =>
    submit('base_ccy', undefined, '/api/v5/trade/cancel-order'),
  )
})

test('Browser rescoring uses every bundle without executing it and detects changed bytes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'browser-evidence-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  function save(path, data) {
    const file = join(dir, path)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
  }
  const versions = {}
  for (const [project, names] of Object.entries(projects)) {
    versions[project] = { [names[0]]: '1.0.0' }
    save('locks/' + project + '/package.json', {})
    save('locks/' + project + '/package-lock.json', {})
  }
  save('run.json', { quick: true, browser: true, versions })
  for (const file of [
    'orders-01.csv',
    'sizes.json',
    'memory.json',
    'rest.csv',
    'stream.csv',
    'binance-clients.csv',
  ])
    save(file, 1)
  save('locks/tools/package.json', { dependencies: { esbuild: '0.28.2' } })
  save('locks/tools/package-lock.json', {
    packages: {
      'node_modules/esbuild': { version: '0.28.2', integrity: 'example' },
    },
  })
  const code = 'throw Error("Rescoring should never execute a bundle.")'
  for (const path of browserFiles) if (path.endsWith('.js')) save(path, code)
  const { rows } = summarizeBrowser(dir, versions)
  assert.equal(rows.length, 7)
  assert.deepEqual(
    rows.filter((r) => r.venues.length === 2).map((r) => r.project),
    ['candidate', 'published', 'unified'],
  )
  for (const row of rows)
    assert.deepEqual(
      [row.minified, row.gzip, row.brotli],
      sizesOf(Buffer.from(code)),
    )
  save('SHA256SUMS', checksums(dir, true))
  save('browser/candidate-binance-okx.js', code + ' ')
  assert.throws(() => score(dir), /input changed/)
  save('browser/candidate-binance-okx.js', '')
  assert.throws(() => summarizeBrowser(dir, versions), /candidate-binance-okx/)
})
