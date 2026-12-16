import { Box } from 'orca'
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { defaults, formatStatus, formatStatuses, pinId, reading, windowId } from './status'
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
  assert.equal(formatStatus(data, defaults).text, '0%')
  assert.equal(formatStatus(data, { ...defaults, account: 'Alpha' }).text, '0%')
  assert.equal(formatStatus(data, { ...defaults, used: true, account: 'Beta' }).text, '30%')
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
    '0%',
  )
})

test('multiple percentages retain server order and mark stale readings', () => {
  const a = { ...row, remaining_percent: 80 }
  const b = { ...row, label: 'Beta', remaining_percent: 20 }
  const c: Item = { ...row, label: 'Gamma', remaining_percent: 35, state: 'stale' }
  const statuses = formatStatuses({ ...data, items: [a, b, c] }, { ...defaults, selection: 'all' })
  assert.deepEqual(
    statuses.map((item) => item.text),
    ['80%', '20%', '35% stale'],
  )
  assert.ok(statuses[2].tooltip.includes('Gamma'))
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
    await view.press({ label: 'Filters' })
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
    await view.press({ label: 'Settings' })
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

test('settings commands open once per token and status options stay independent of panel details', async () => {
  let snapshot = { ...ready, settingsOpen: true, settingsToken: 1 }
  const host = mockHost({
    requests: {
      'quota.get': snapshot,
      'quota.settings': ({ revision, settings }) => {
        assert.equal(revision, snapshot.revision)
        snapshot = { ...snapshot, settings, revision: revision + 1 }
        return true
      },
    },
  })
  const view = await mount(panel, { host })
  try {
    await view.select({ label: 'Style' }, 'detailed')
    assert.equal(snapshot.settings.details, false)
    assert.equal(snapshot.settings.style, 'detailed')
    await view.post('quota.changed', snapshot)
    await view.select({ label: 'Limits' }, 'pinned')
    assert.equal(snapshot.settings.pin, pinId(row))
    await view.post('quota.changed', snapshot)
    await view.select({ label: 'Pinned limit' }, pinId(data.items[1]))
    assert.equal(snapshot.settings.pin, pinId(data.items[1]))
    await view.post('quota.changed', snapshot)
    await view.toggle({ label: 'Reset countdown' })
    assert.equal(snapshot.settings.countdown, !defaults.countdown)
    await view.post('quota.changed', snapshot)
    await view.select({ label: 'Limits' }, 'all')
    assert.equal(snapshot.settings.selection, 'all')
    await view.press({ label: 'Close settings' })
    await view.post('quota.changed', snapshot)
    assert.equal(view.find({ label: 'Style' }), null)
    await view.post('quota.changed', {
      ...snapshot,
      revision: snapshot.revision + 1,
      settingsToken: 2,
    })
    assert.ok(view.find({ label: 'Style' }))
    await view.press({ text: 'Connection settings' })
    assert.ok(view.find({ label: 'Quota key' }))
    await view.press({ label: 'Close connection' })
    assert.ok(view.find({ label: 'Style' }))
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
  } finally {
    await view.unmount()
  }
})

test('single aggregate shows a native meter and relative reset without extra filters or Mean', async () => {
  const aggregate: Item = {
    provider: 'codex',
    scope: 'main',
    window_seconds: 18000,
    remaining_percent: 0,
    state: 'fresh',
    observed_at: row.observed_at,
    method: 'mean',
    reset_at: '2099-01-02T03:04:05Z',
  }
  const host = mockHost({
    requests: {
      'quota.get': { ...ready, data: { version: 1, mode: 'aggregate', items: [aggregate] } },
    },
  })
  const view = await mount(panel, { host })
  try {
    assert.equal(view.find({ text: /Mean/ }), null)
    assert.equal(view.find({ label: 'Filters' }), null)
    assert.equal(view.find({ label: 'Quota key' }), null)
    assert.equal(view.find({ type: 'Progress' })?.props.value, 0)
    assert.ok(
      view
        .findAll({ type: 'RelativeTime' })
        .some(({ props }) => props.at === Date.parse(aggregate.reset_at!)),
    )
    assert.equal(view.findAll({ type: 'Image' }).length, 1)
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
  } finally {
    await view.unmount()
  }
})

test('narrow containers keep long account labels, fallback providers and wrapping actions', async () => {
  const label = 'Studio account for the longer product development project'
  for (const width of [240, 320, 390]) {
    const host = mockHost({
      requests: {
        'quota.get': {
          ...ready,
          data: { ...data, items: [...data.items, { ...row, provider: 'custom', label }] },
        },
      },
    })
    const view = await mount(
      {
        setup: panel.setup,
        default: () => (
          <Box width={width}>
            <panel.default />
          </Box>
        ),
      },
      { host },
    )
    try {
      assert.ok(view.find({ text: label }))
      assert.ok(view.find({ text: 'custom' }))
      assert.equal(view.findAll({ text: 'Codex', type: 'Text' }).length, 1)
      assert.equal(view.findAll({ type: 'Image' }).length, 1)
      assert.equal(view.find({ type: 'Grid' })?.props.minItemWidth, 'md')
      assert.ok(
        view.findAll({ type: 'Row', text: /Remaining.*Used/ }).every(({ props }) => props.wrap),
      )
      await view.press({ label: 'Filters' })
      assert.ok(view.find({ label: 'Account' }))
      assert.deepEqual(view.errors, [])
      assert.deepEqual(view.warnings, [])
    } finally {
      await view.unmount()
    }
  }
})

test('connection and settings contain no promotional controls', async () => {
  for (const snapshot of [
    {...ready, state:'setup' as const, data:null},
    {...ready, settingsOpen:true, settingsToken:1},
  ]) {
    const host = mockHost({requests:{'quota.get':snapshot}})
    const view = await mount(panel,{host})
    try {
      assert.equal(view.find({text:'View example'}),null)
      assert.equal(view.find({text:'Supported providers'}),null)
      assert.equal(view.findAll({type:'Image'}).length,0)
      assert.deepEqual(view.errors,[])
    } finally {await view.unmount()}
  }
})
