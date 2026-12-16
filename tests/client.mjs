import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { fetchQuota, normalizeUrl, parseQuota } from '../src/client.ts'

test('only HTTPS or local test endpoints', () => {
  for (const url of [
    'http://example.org',
    'http://localhost.example.org',
    'https://user@example.org',
    'https://example.org?token=x',
    'file:///tmp',
    'https://example.org/#x',
  ]) {
    assert.throws(() => normalizeUrl(url))
  }
  assert.equal(normalizeUrl('https://Example.org/base/'), 'https://example.org/base')
  assert.equal(normalizeUrl('http://[::1]:8080/'), 'http://[::1]:8080')
})

test('GET, Bearer, zero, 401, no redirects and cancellation', async (t) => {
  let calls = 0
  const server = createServer((req, res) => {
    calls++
    assert.equal(req.method, 'GET')
    assert.equal(req.headers.authorization, 'Bearer synthetic')
    if (req.url === '/redirect/v1/quota') res.writeHead(302, { Location: '/v1/quota' })
    else if (req.url === '/denied/v1/quota') res.writeHead(401)
    else assert.equal(req.url, '/v1/quota')
    res.end(
      JSON.stringify({
        version: 1,
        mode: 'aliases',
        items: [
          {
            provider: 'codex',
            scope: 'main',
            label: 'A',
            state: 'fresh',
            window_seconds: 0,
            remaining_percent: 0,
            observed_at: new Date().toISOString(),
          },
        ],
      }),
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const get = (path, signal = AbortSignal.timeout(3000)) =>
    fetchQuota('http://127.0.0.1:' + server.address().port + path, 'synthetic', signal)
  assert.equal((await get('')).items[0].remaining_percent, 0)
  await assert.rejects(get('/denied'), { status: 401 })
  await assert.rejects(get('/redirect'))
  await assert.rejects(get('', AbortSignal.abort()))
  assert.equal(calls, 3)
})

test('reject malformed results', () => {
  for (const item of [
    null,
    {},
    { provider: 'a', scope: 'main', window_seconds: 0, state: 'fresh', remaining_percent: 101 },
  ])
    assert.throws(() => parseQuota({ version: 1, mode: 'aliases', items: [item] }))
})

test('aggregate and detailed projections preserve permitted fields only', () => {
  const item = {
    provider: 'codex',
    scope: 'main',
    window_seconds: 604800,
    state: 'fresh',
    remaining_percent: 50,
    observed_at: '2026-01-02T03:04:05Z',
    method: 'mean',
    label: 'Example',
    email: 'demo@example.org',
    internal_id: 'hidden',
  }
  const read = (mode) => parseQuota({ version: 1, mode, items: [item] }).items[0]
  assert.equal(read('aggregate').method, 'mean')
  assert.equal(read('aggregate').label, undefined)
  assert.equal(read('anonymous').email, undefined)
  assert.equal(read('detailed').email, item.email)
  assert.equal(read('detailed').internal_id, undefined)
})
