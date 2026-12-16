import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import type { Snapshot } from './protocol'

test('only delivered alerts stay quiet across refresh and restart', async () => {
  const original = globalThis.fetch
  let allowed = false
  let absent = false
  const host = mockHost({ results: { 'notifications.show': () => ({ delivered: allowed }) } })
  globalThis.fetch = async () => Response.json({
    version: 1, mode: 'aliases',
    items: absent ? [] : [{ provider: 'codex', scope: 'main', label: 'Blue', window_seconds: 604800,
      remaining_percent: 4, state: 'fresh', observed_at: new Date().toISOString() }],
  })
  let worker = await mountWorker(main, { host })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const get = async () => (await worker.request('quota.get')) as Snapshot
  try {
    await worker.request('quota.connect', { url: 'https://quota.example', key: 'demo' })
    await settle()
    const first = await get()
    await worker.request('quota.settings', {
      revision: first.revision, settings: { ...first.settings, notify: true },
    })
    await settle()
    assert.ok((await get()).message.includes('Could not deliver'))
    await worker.request('quota.refresh')
    await settle()
    assert.equal(host.callsOf('notifications.show').length, 2)
    await worker.deactivate()
    allowed = true
    worker = await mountWorker(main, { host })
    await settle()
    assert.equal(host.callsOf('notifications.show').length, 3)
    assert.equal((await get()).message, '')
    absent = true
    await worker.request('quota.refresh')
    await worker.deactivate()
    absent = false
    worker = await mountWorker(main, { host })
    await settle()
    assert.equal(host.callsOf('notifications.show').length, 3)
  } finally {
    await worker.deactivate()
    globalThis.fetch = original
  }
})

test('URL change aborts old request, drops its late response and never reuses a key', async () => {
  const saved = globalThis.fetch
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  const get = async () => (await worker.request('quota.get')) as Snapshot
  const calls: string[] = []
  let resolve!: (r: Response) => void
  let signal: AbortSignal | undefined
  const late = new Promise<Response>((done) => {
    resolve = done
  })
  const response = (label: string) =>
    Response.json({
      version: 1,
      mode: 'aliases',
      items: [
        {
          provider: 'codex',
          scope: 'main',
          label,
          window_seconds: 18000,
          state: 'fresh',
          remaining_percent: 42,
          observed_at: new Date().toISOString(),
        },
      ],
    })
  globalThis.fetch = async (url, options) => {
    calls.push(url + ' ' + new Headers(options?.headers).get('authorization'))
    if (calls.length === 1) {
      signal = options?.signal ?? undefined
      return late
    }
    return calls.length === 2 ? response('B') : new Response(null, { status: 401 })
  }
  try {
    await worker.request('quota.connect', { url: 'https://one.example', key: 'synthetic-one' })
    await worker.request('quota.connect', { url: 'https://two.example', key: '' })
    assert.equal(signal?.aborted, true)
    assert.equal((await get()).data, null)
    assert.deepEqual(host.data().secrets, {})
    await worker.request('quota.connect', { url: 'https://two.example', key: 'synthetic-two' })
    resolve(response('A'))
    await new Promise((done) => setTimeout(done, 0))
    assert.equal((await get()).data?.items[0].label, 'B')
    assert.deepEqual(calls, [
      'https://one.example/v1/quota Bearer synthetic-one',
      'https://two.example/v1/quota Bearer synthetic-two',
    ])
    assert.ok(!JSON.stringify(worker.posts).includes('synthetic'))
    assert.deepEqual(host.data().storage, {})
    const current = await get()
    await worker.request('quota.settings', {
      revision: current.revision,
      settings: { ...current.settings, account: 'B' },
    })
    await worker.request('quota.refresh')
    const denied = await get()
    assert.equal(denied.state, 'denied')
    assert.equal(denied.data, null)
    assert.equal(denied.settings.account, '')
    assert.deepEqual(host.data().secrets, {})
    assert.ok(!JSON.stringify(host.callsOf('statusBar.update').at(-1)).includes('42%'))
    assert.deepEqual(worker.refusals, [])
  } finally {
    globalThis.fetch = saved
    await worker.deactivate()
  }
})

test('encrypted preferences and quiet alerts survive restart and reset on policy change', async () => {
  const original = globalThis.fetch
  let mode = 'aliases'
  const host = mockHost({ results: { 'notifications.show': { delivered: true } } })
  const url = 'https://quota.example.org'
  globalThis.fetch = async () =>
    Response.json({
      version: 1,
      mode,
      items: [
        {
          provider: 'codex',
          label: 'Private alias',
          scope: 'spark',
          window_seconds: 18000,
          state: 'fresh',
          observed_at: new Date().toISOString(),
          remaining_percent: 4,
          method: 'min',
          email: 'private@example.org',
        },
      ],
    })
  let worker = await mountWorker(main, { host })
  const get = async () => (await worker.request('quota.get')) as Snapshot
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  try {
    await worker.request('quota.connect', { url, key: 'synthetic' })
    await settle()
    const first = await get()
    assert.equal(host.callsOf('notifications.show').length, 0)
    await worker.request('quota.settings', {
      revision: first.revision,
      settings: {
        ...first.settings,
        group: 'account',
        notify: true,
        used: true,
        account: 'Private alias',
      },
    })
    await worker.request('quota.refresh')
    await settle()
    const calls = host.callsOf('notifications.show')
    assert.equal(calls.length, 1)
    assert.ok(!JSON.stringify(calls).includes('Private alias'))
    assert.deepEqual(host.data().storage, {})
    await worker.deactivate()
    worker = await mountWorker(main, { host })
    await settle()
    const restored = await get()
    assert.equal(restored.settings.used, true)
    assert.equal(restored.settings.group, 'account')
    assert.equal(host.callsOf('notifications.show').length, 1)
    mode = 'aggregate'
    await worker.request('quota.refresh')
    await settle()
    const changed = await get()
    assert.equal(changed.settings.notify, false)
    assert.equal(changed.settings.account, '')
    assert.ok(!JSON.stringify(changed).includes('Private alias'))
    assert.ok(!JSON.stringify(host.data().secrets).includes('Private alias'))
    await worker.request('quota.disconnect')
    assert.deepEqual(host.data().secrets, {})
  } finally {
    await worker.deactivate()
    globalThis.fetch = original
  }
})

test('palette changes display, refreshes and clears extra indicators', async () => {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return Response.json({ version: 1, mode: 'aliases',
      items: [74, 15].map(n => ({ provider: 'codex', scope: 'main', label: 'Item ' + n,
        window_seconds: 604800, remaining_percent: n, state: 'fresh', observed_at: new Date().toISOString() })) })
  }
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  const get = async () => (await worker.request('quota.get')) as Snapshot
  try {
    await worker.request('quota.connect', {url:'https://test.example',key:'synthetic'})
    await new Promise(done => setTimeout(done,0))
    await worker.command('toggle')
    await worker.command('compact')
    await worker.command('refresh')
    const current = await get()
    assert.equal(current.settings.used, true)
    assert.equal(current.settings.details, true)
    assert.equal(calls, 2)
    for (const position of ['left','right','hidden','left'] as const) {
      const now = await get()
      await worker.request('quota.settings',{revision:now.revision,settings:{...now.settings,position}})
      await new Promise(done => setTimeout(done,0))
      const calls = host.callsOf('statusBar.update').slice(-8)
      const visible = calls.map((v,i)=>JSON.stringify(v).includes('"visible":true') ? i : -1).filter(i=>i>=0)
      assert.deepEqual(visible, position === 'left' ? [0] : position === 'right' ? [4] : [])
    }
    for (const selection of ['all','auto'] as const) {
      const now = await get()
      await worker.request('quota.settings',{revision:now.revision,settings:{...now.settings,selection}})
      await new Promise(done => setTimeout(done,0))
      const calls = host.callsOf('statusBar.update').slice(-8)
      assert.equal(calls.length, 8)
      assert.ok(JSON.stringify(calls[1]).includes('"visible":' + (selection === 'all')))
    }
  } finally {
    await worker.deactivate()
    globalThis.fetch = original
  }
})
