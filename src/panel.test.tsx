import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { defaults, formatStatus, reading, windowId } from './status'
import type { Snapshot } from './protocol'
import type { Item, QuotaResponse } from './client'

const row: Item = {
  provider: 'codex',
  scope: 'main',
  label: 'Alpha',
  window_seconds: 0,
  state: 'fresh',
  remaining_percent: 0,
  observed_at: '2026-01-02T03:04:05Z',
}
const data: QuotaResponse = {
  version: 1,
  mode: 'aliases',
  items: [row, { ...row, label: 'Beta', remaining_percent: 70 }],
}
const ready: Snapshot = {
  revision: 1,
  url: 'https://example.org',
  settings: defaults,
  state: 'ready',
  data,
  message: '',
}

test('zero, multiple accounts, unknown and absent windows, stale, expired and aggregate', () => {
  assert.equal(formatStatus(data, defaults).text, '0% · 70% left')
  assert.equal(formatStatus(data, { ...defaults, account: 'Alpha' }).text, '0% left')
  assert.equal(formatStatus(data, { ...defaults, used: true, account: 'Beta' }).text, '30% used')
  assert.equal(
    formatStatus(data, { ...defaults, window: windowId({ ...row, window_seconds: 18000 }) }).text,
    'Quota N/A',
  )
  assert.equal(
    reading({ ...row, reset_at: '2026-01-01T00:00:00Z' }, false, Date.UTC(2026, 1)).text,
    'N/A',
  )
  assert.equal(
    reading({ ...row, state: 'unavailable', remaining_percent: null }, true, 0).text,
    'N/A',
  )
  assert.equal(reading({ ...row, state: 'stale' }, false, 0).stale, true)
  assert.equal(
    formatStatus(
      { ...data, mode: 'aggregate', items: [{ ...row, label: undefined, method: 'mean' }] },
      defaults,
    ).text,
    'Mean 0% left',
  )
})

test('multiple percentages retain server order and mark stale readings', () => {
  const a = { ...row, remaining_percent: 80 }
  const b = { ...row, label: 'Beta', remaining_percent: 20 }
  const c: Item = { ...row, label: 'Gamma', remaining_percent: 35, state: 'stale' }
  const status = (items: Item[]) => formatStatus({ ...data, items }, defaults)
  assert.equal(status([a, b]).text, '80% · 20% left')
  assert.equal(status([a, b, row]).text, '80% · 20% left +1')
  assert.equal(status([c, b]).text, '35% stale · 20% left')
  assert.equal(status([a, b, c]).text, '80% · 20% left +1 (incl. stale)')
  assert.ok(status([a, b, c]).tooltip.includes('Gamma Main · Unknown window 35% left (stale)'))
})

test('dashboard groups accounts, accepts selections and ignores older snapshots after denial', async () => {
  let selected = ''
  let used = false
  let detailed = false
  let group = ''
  const host = mockHost({
    requests: {
      'quota.get': ready,
      'quota.settings': ({ settings }) => {
        selected = settings.account
        used = settings.used
        detailed = settings.details
        group = settings.group
        return true
      },
    },
  })
  const view = await mount(panel, { host })
  try {
    assert.ok(view.find({ text: 'Alpha' }))
    assert.ok(view.find({ text: '0%' }))
    assert.ok(view.find({ text: '70%' }))
    await view.press({ text: 'Used' })
    assert.equal(used, true)
    await view.press({ text: 'Details' })
    assert.equal(detailed, true)
    await view.press({ text: 'Remaining' })
    assert.equal(used, false)
    await view.press({ text: 'Filters' })
    await view.select({ label: 'Account' }, '_Beta')
    assert.equal(selected, 'Beta')
    await view.press({ text: 'Group by account' })
    assert.equal(group, 'account')
    await view.post('quota.changed', {
      ...ready,
      revision: 2,
      settings: { ...defaults, group: 'account' },
    })
    assert.ok(view.find({ text: 'Group by window' }))
    await view.press({ label: 'Display and alerts' })
    await view.toggle({ label: 'Low-quota alerts' })
    await view.slide({ label: 'Warning (%)' }, 30)
    await view.post('quota.changed', { ...ready, state: 'denied', data: null, revision: 3 })
    await view.post('quota.changed', ready)
    assert.equal(view.find({ text: '70%' }), null)
    await view.type({ label: 'Quota key' }, 'synthetic')
    await view.type({ label: 'Server URL' }, 'https://new.example')
    assert.equal(view.valueOf({ label: 'Quota key' }), '')
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
  } finally {
    await view.unmount()
  }
})
