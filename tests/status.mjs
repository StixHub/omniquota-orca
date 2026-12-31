import { test } from 'node:test'
import assert from 'node:assert/strict'
import { windowTitle, indicators, preset, defaults, formatStatus, formatStatuses, pinId, methodTitle } from '../src/status.ts'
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
  assert.equal(formatStatus(data, defaults, now).text, '0% 1m')
  assert.equal(formatStatus(data, { ...defaults, used: true }, now).text, '100% 1m')
  assert.equal(formatStatus(data, defaults, now + 1000).text, 'N/A')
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
    assert.equal(formatStatus(data, defaults).text, '0%')
    assert.equal(methodTitle(data.items[0]), title)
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
    ['codex', 'claude', 'antigravity', 'new-provider'].map(providerTitle),
    ['Codex', 'Claude', 'Antigravity', 'new-provider'],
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
    ['min', 'Maximum used'],
    ['max', 'Minimum used'],
  ]) {
    const data = snapshot('aggregate', { ...sample, method })
    assert.equal(formatStatus(data, { ...defaults, used: true }).text, '100%')
    assert.equal(methodTitle(data.items[0], true), expected)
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

test('native styles, reset countdown and bounded measurement tooltip', () => {
  const now = Date.parse(sample.observed_at)
  const data = snapshot('aliases', {
    ...sample, remaining_percent: 65, label: 'Long'.repeat(100),
    reset_at: new Date(now + 138 * 3600000).toISOString(),
  })
  const status = (patch) => formatStatus(data, { ...defaults, ...patch }, now)
  const compact = status()
  assert.equal(compact.text, '65% 5d 18h')
  assert.equal(compact.tone, 'success')
  assert.equal(status({ style: 'minimal' }).text, '65%')
  assert.equal(status({ countdown: false, used: true }).text, '35%')
  assert.equal(status({ style: 'detailed' }).text, 'Claude Sonnet · 5h 65% 5d 18h')
  assert.ok(compact.tooltip.length <= 256)
  assert.match(compact.tooltip, /35% used · 65% remaining/)
  assert.match(compact.tooltip, /Reset .*\nfresh · Measured /)
  assert.doesNotMatch(compact.tooltip, /member@example/)
})

test('automatic selection favors fresh quota, pinned respects filters and expiry', () => {
  const now = Date.parse(sample.observed_at)
  const data = parseQuota({ version: 1, mode: 'aliases', items: [
    { ...sample, state: 'stale' },
    { ...sample, label: 'Gone', reset_at: sample.observed_at },
    { ...sample, label: 'Other', remaining_percent: 60 },
    { ...sample, label: 'Low', remaining_percent: 20 },
  ] })
  const status = (patch) => formatStatus(data, { ...defaults, ...patch }, now)
  assert.equal(status().text, '20%')
  assert.equal(status().tone, 'warning')
  assert.equal(status({ used: true }).text, '80%')
  const pinned = { selection: 'pinned', pin: pinId(data.items[2]) }
  assert.equal(status(pinned).text, '60%')
  assert.equal(status({ ...pinned, account: 'Low' }).text, '20%')
  assert.equal(status({ account: 'Studio' }).text, '0% stale')
  const expired = status({ ...pinned, pin: pinId(data.items[1]) })
  assert.equal(expired.text, 'N/A')
  assert.equal(expired.tone, 'neutral')
  assert.match(expired.tooltip, /Awaiting measurement/)
  assert.equal(status({ provider: 'missing' }).text, 'Quota N/A')
  assert.equal(reading({ ...sample, remaining_percent: 10 }, false, now).tone, 'danger')
})

test('all returns at most four separate statuses in server order', () => {
  const data = parseQuota({ version: 1, mode: 'aliases', items:
    Array.from({ length: 10 }, (_, i) => ({ ...sample, label: String(i), remaining_percent: 90 - i })),
  })
  const settings = { ...defaults, selection: 'all' }
  const statuses = formatStatuses(data, settings)
  assert.equal(statuses.length, 4)
  assert.deepEqual(formatStatus(data, settings), statuses[0])
  assert.equal(statuses[0].text, '90%')
  assert.equal(statuses[3].text, '87%')
  assert.equal(formatStatus(data, defaults).text, '81%')
})

test('legacy settings migrate and unavailable pins fall back to auto', () => {
  const data = snapshot('aliases', sample)
  assert.deepEqual(reconcile(data, null), defaults)
  const legacy = reconcile(data, { details: true, warning: 25, critical: 10 })
  assert.equal(legacy.style, 'detailed')
  assert.equal(legacy.warning, 25)
  const settings = { ...defaults, selection: 'pinned', pin: pinId(sample), countdown: false }
  assert.deepEqual(reconcile(data, settings), settings)
  assert.deepEqual(reconcile(data, { style: 'invalid', selection: 'pinned', pin: 'missing' }), defaults)
  assert.equal(pinId({ ...sample, remaining_percent: 50 }), settings.pin)
  assert.notEqual(pinId({ ...sample, scope: 'opus' }), settings.pin)
})

test('presets, custom indicator fields, color modes and missing resets', () => {
  const now = Date.UTC(2026, 0)
  const data = {items: [{provider: 'codex', scope:'main', window_seconds:604800, state:'fresh',
    remaining_percent:56, reset_at:new Date(now + 27*3600000).toISOString()}]}
  const item = (style, patch={}) => indicators(data, {...defaults,...preset(style),...patch}, now)[0]
  assert.equal(item('minimal').text,'◴ 56%')
  assert.equal(item('compact').text,'◴ 56% 1d 3h')
  assert.equal(item('extended',{icon:false}).text,'Codex 56% 1d 3h')
  assert.equal(item('provider').text,'◴ Codex 56%')
  assert.equal(item('visual').text,'◴ ▰▰▰▱▱ 56%')
  assert.equal(item('countdown').text,'◴ 1d 3h')
  assert.equal(item('detailed').text,'◴ Codex Weekly 56% 1d 3h')
  const custom = reconcile(data,{style:'custom', icon:false, position:'right', showLimit:true, countdown:false})
  assert.equal(indicators(data,custom,now)[0].text,'Weekly 56%')
  assert.deepEqual(reconcile(data, custom), custom)
  assert.equal(item('compact',{color:'always'}).tone,'success')
  delete data.items[0].reset_at
  assert.equal(item('countdown').text,'◴ 56%')
  data.items[0].remaining_percent=0
  assert.equal(item('compact').tone,'danger')
  for(const color of ['native','mono']) assert.equal(item('compact',{color}).tone,'neutral')
})
test('combined percentages respect used mode, status priority and the four-slot limit',()=>{
  const data = {items:[80,20,0,50,5].map(remaining_percent=>({...sample,remaining_percent,state:'fresh'}))}
  const result = indicators(data,{...defaults,style:'countdown',selection:'all',grouped:true,used:true})
  assert.equal(result.length,1)
  assert.equal(result[0].text,'◴ 20% · 80% · 100% · 50%')
  assert.equal(result[0].tone,'danger')
})

test('main windows have concise labels', () => {
  const title = window_seconds => windowTitle({scope:'main', window_seconds})
  assert.deepEqual([604800, 86400, 18000, 7200].map(title), ['Weekly','Daily','5h','2h'])
})

test('OpenCode Go supports three distinct windows alongside Codex', async () => {
  const { providerTitle } = await import('../src/status.ts')
  const { providerIcon } = await import('../src/icons.ts')
  const provider = 'opencode-go'
  assert.equal(providerTitle(provider), 'OpenCode Go')
  assert.equal(providerIcon(provider), 'docs/assets/providers/opencode.png')
  const { items } = parseQuota({
    version: 1, mode: 'aggregate',
    items: [18000, 604800, 0].map(window_seconds => ({
      provider, scope: window_seconds ? 'main' : 'monthly', window_seconds,
      remaining_percent: 0, state: 'fresh', method: 'mean',
      observed_at: new Date().toISOString(),
    })),
  })
  assert.deepEqual(items.map(windowTitle), ['5h', 'Weekly', 'Monthly'])
  assert.notEqual(pinId(items[0]), pinId({ ...items[0], provider: 'codex' }))
})
