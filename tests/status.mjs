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

import { alerts, reading, reconcile, providerTitle, windowId } from '../src/status.ts'

const sample = {
  provider: 'claude',
  scope: 'sonnet',
  window_seconds: 18000,
  state: 'fresh',
  remaining_percent: 0,
  observed_at: '2026-03-01T10:00:00Z',
  label: 'Studio',
  plan: 'Team',
  status: 'fresh',
  email: 'member@example.org',
  name: 'Member',
}
const snapshot = (mode, item) => parseQuota({ version: 1, mode, items: [item] })

test('mode allowlists and aggregate method labels', () => {
  for (const [method, title] of Object.entries({
    mean: 'Mean',
    weighted: 'Weighted mean',
    min: 'Minimum',
    max: 'Maximum',
  })) {
    const data = snapshot('aggregate', { ...sample, method })
    assert.equal(formatStatus(data, defaults).text, title + ' 0% left')
    assert.equal(reading({ ...data.items[0], state: 'stale' }, false, 0).value, null)
    for (const field of ['label', 'plan', 'status', 'email', 'name'])
      assert.ok(!(field in data.items[0]))
  }
  assert.throws(() => snapshot('aggregate', { ...sample, method: 'sum' }))
  for (const mode of ['anonymous', 'aliases', 'detailed']) {
    const item = snapshot(mode, sample).items[0]
    assert.equal(item.plan, mode === 'anonymous' ? undefined : sample.plan)
    for (const field of ['name', 'email', 'status'])
      assert.equal(item[field], mode === 'detailed' ? sample[field] : undefined)
  }
  assert.deepEqual(
    ['codex', 'claude', 'gemini', 'antigravity', 'new-provider'].map(providerTitle),
    ['Codex', 'Claude', 'Gemini', 'Antigravity', 'new-provider'],
  )
})

test('fresh alerts use remaining quota, respect scope and rearm after recovery', () => {
  const data = snapshot('aliases', sample)
  const s = {
    ...defaults,
    used: true,
    notify: true,
    warning: 18,
    critical: 5,
    window: windowId(sample),
  }
  const evaluate = (patch, ids = []) => alerts(snapshot('aliases', { ...sample, ...patch }), s, ids)
  const low = evaluate({ remaining_percent: 18 })
  assert.equal(low.count, 1)
  assert.equal(alerts(data, defaults, []).count, 0)
  assert.equal(evaluate({ scope: 'other' }).count, 0)
  assert.equal(evaluate({ state: 'stale' }).count, 0)
  assert.equal(evaluate({ state: 'unavailable', remaining_percent: null }).count, 0)
  assert.equal(evaluate({ reset_at: '2020-01-01T00:00:00Z' }).count, 0)
  assert.equal(evaluate({}, low.ids).count, 0)
  assert.equal(evaluate({}, evaluate({ state: 'stale' }, low.ids).ids).count, 0)
  assert.equal(evaluate({}, evaluate({ remaining_percent: 19 }, low.ids).ids).count, 1)
  assert.equal(reading({ ...sample, remaining_percent: 5 }, true, 0, s).tone, 'danger')
  assert.equal(reading({ ...sample, remaining_percent: 6 }, true, 0, s).tone, 'warning')
  assert.equal(reading({ ...sample, remaining_percent: 19 }, true, 0, s).tone, 'success')
  const changed = reconcile(data, { ...s, account: 'Removed' })
  assert.equal(changed.notify, false)
  assert.equal(changed.account, '')
})

test('used extrema invert the remaining ranking and filtered rows stay quiet', () => {
  for (const [method, expected] of [
    ['min', 'Maximum 100% used'],
    ['max', 'Minimum 100% used'],
  ]) {
    const data = snapshot('aggregate', { ...sample, method })
    assert.equal(formatStatus(data, { ...defaults, used: true }).text, expected)
  }
  const both = parseQuota({
    version: 1,
    mode: 'aliases',
    items: [sample, { ...sample, label: 'Lab' }],
  })
  const s = { ...defaults, notify: true }
  const low = alerts(both, s, [])
  assert.equal(low.count, 2)
  const filtered = alerts(both, { ...s, account: 'Lab' }, low.ids)
  assert.equal(alerts(both, s, filtered.ids).count, 0)
})

test('reset estimates may move or disappear without triggering duplicate alerts', () => {
  const s = { ...defaults, notify: true }
  const now = Date.parse(sample.observed_at)
  const data = snapshot('aliases', { ...sample, reset_at: new Date(now + 10000).toISOString() })
  const first = alerts(data, s, [], now)
  const missing = snapshot('aliases', { ...sample, state: 'unavailable', remaining_percent: null })
  const quiet = alerts(missing, s, first.ids, now + 1000)
  const later = snapshot('aliases', { ...sample, reset_at: new Date(now + 20000).toISOString() })
  assert.equal(alerts(later, s, quiet.ids, now + 2000).count, 0)
  assert.equal(alerts(later, s, quiet.ids, now + 10000).count, 1)
  assert.equal(reading({ ...sample, remaining_percent: 0.001 }, false, now).text, '<0.01%')
})

test('a missing window or unknown placeholder does not rearm a delivered alert', () => {
  const s = { ...defaults, notify: true }
  const now = Date.parse(sample.observed_at)
  const low = snapshot('aliases', { ...sample, remaining_percent: 4 })
  const gap = snapshot('aliases', {
    ...sample, scope: 'main', window_seconds: 0, state: 'unavailable', remaining_percent: null,
  })
  const first = alerts(low, s, [], now)
  const missing = alerts(gap, s, first.ids, now + 60000)
  const empty = alerts({ ...gap, items: [] }, s, missing.ids, now + 120000)
  assert.equal(alerts(low, s, empty.ids, now + 180000).count, 0)
  assert.equal(alerts(low, s, empty.ids, now + 90000000).count, 1)
  assert.deepEqual(alerts(gap, defaults, first.ids, now).ids, [])
  const reset = new Date(now + 600000).toISOString()
  const timed = alerts(snapshot('aliases', { ...sample, reset_at: reset }), s, [], now)
  const hidden = alerts(gap, s, timed.ids, now + 60000)
  assert.equal(alerts(low, s, hidden.ids, now + 120000).count, 0)
  assert.equal(alerts(low, s, hidden.ids, now + 600000).count, 1)
})
