import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaults, formatStatus } from '../src/status.ts'
import { parseQuota } from '../src/client.ts'

test('multiple windows, used percentage and reset boundary', () => {
  const now = Date.UTC(2026, 0)
  const data = parseQuota({
    version: 1,
    mode: 'aliases',
    items: [80, 20, 0].map((remaining_percent, i) => ({
      provider: 'codex',
      label: 'Example',
      scope: 'main',
      state: 'fresh',
      window_seconds: [18000, 604800, 0][i],
      remaining_percent,
      observed_at: new Date(now).toISOString(),
      reset_at: new Date(now + 1000).toISOString(),
    })),
  })
  assert.equal(formatStatus(data, defaults, now).text, '80% · 20% left +1')
  assert.equal(formatStatus(data, { ...defaults, used: true }, now).text, '20% · 80% used +1')
  assert.equal(formatStatus(data, defaults, now + 1000).text, 'N/A · N/A left +1')
})
