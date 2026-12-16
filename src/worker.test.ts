import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import type { Snapshot } from './protocol'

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
