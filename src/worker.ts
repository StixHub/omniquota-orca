import type { OrcaWorkerApi } from 'orca/worker'
import { type QuotaResponse, fetchQuota, normalizeUrl, QuotaError } from './client'
import { alerts, defaults, formatStatus, reconcile, type Settings, type StatusItem } from './status'
import type { Snapshot } from './protocol'

const secret = 'connection'
let stop: (() => Promise<void>) | undefined
export function deactivate() {
  return stop?.()
}

export default async function activate(orca: OrcaWorkerApi) {
  let snapshot: Snapshot = {
    revision: 0,
    url: '',
    settings: defaults,
    state: 'setup',
    data: null,
    message: 'Connect to OmniQuota',
  }
  let key = ''
  let active: AbortController | undefined
  let resetTimer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let writes = Promise.resolve()
  let statusWrites = Promise.resolve()
  let generation = 0

  type Preferences = { mode: string; settings: Settings; low: string[] }
  let saved: Preferences | undefined

  function apply(data: QuotaResponse, input?: Settings) {
    const prior = saved?.mode === data.mode ? saved : undefined
    const settings = reconcile(data, input ?? prior?.settings ?? defaults)
    const { count, ids } = alerts(data, settings, prior?.low ?? [])
    const next = { mode: data.mode, settings, low: ids }
    publish({ data, settings, state: 'ready', message: '' })
    const id = generation
    if (JSON.stringify(next) !== JSON.stringify(saved)) {
      saved = next
      const record = JSON.stringify({ url: snapshot.url, key, preferences: next })
      writes = writes
        .then(async () => {
          if (generation === id && key) await orca.secrets.set(secret, record)
        })
        .catch(() => {
          if (id === generation && key && saved === next)
            publish({ message: 'Could not save preferences. Changes may be lost on restart.' })
        })
    }
    if (count) {
      // Keep profile metadata and quota values off the lock screen.
      void orca.host
        .call('notifications.show', {
          title: 'Low quota',
          body:
            count === 1
              ? 'One window is running low. Open OmniQuota for details.'
              : count + ' windows are running low. Open OmniQuota for details.',
        })
        .then(({ delivered }) => {
          if (!delivered) throw Error()
        })
        .catch(() => {
          if (id === generation && saved?.settings.notify && key)
            publish({
              message: 'Could not deliver a quota alert. Check desktop notification permissions.',
            })
        })
    }
  }

  function publish(change: Partial<Snapshot>) {
    if (stopped) return
    snapshot = { ...snapshot, ...change, revision: snapshot.revision + 1 }
    orca.panels.post('quota.changed', snapshot)
    const current = snapshot
    statusWrites = statusWrites
      .then(async () => {
        if (current !== snapshot || stopped) return
        const status: StatusItem = current.data
          ? formatStatus(current.data, current.settings)
          : {
              text:
                current.state === 'setup'
                  ? 'Connect quota'
                  : current.state === 'loading'
                    ? 'Quota …'
                    : 'Quota N/A',
              tooltip: current.message,
              tone: current.state === 'denied' || current.state === 'error' ? 'warning' : 'neutral',
            }
        await orca.host.call('statusBar.update', {
          id: 'quota',
          ...status,
          tooltip: status.tooltip.slice(0, 900) + '\nOpen OmniQuota in the right sidebar.',
        })
      })
      .catch(() => {
        /* Desktop status bar may be unavailable. */
      })

    clearTimeout(resetTimer)
    const now = Date.now()
    const next = current.data?.items.reduce((min, row) => {
      const at = row.reset_at && Date.parse(row.reset_at)
      return at && at > now ? Math.min(at, min) : min
    }, Infinity)
    if (next && next < now + 2147483647) resetTimer = setTimeout(() => publish({}), next - now)
  }

  async function refresh() {
    if (!key || active || stopped) return false
    const request = (active = new AbortController())
    const timeout = setTimeout(() => request.abort(), 10000)
    publish({ state: 'loading', message: 'Refreshing…' })
    try {
      const data = await fetchQuota(snapshot.url, key, request.signal)
      if (stopped || request !== active) return false
      apply(data)
    } catch (error) {
      if (stopped || request !== active) return false
      if (error instanceof QuotaError && [401, 403].includes(error.status)) {
        key = ''
        saved = undefined
        publish({
          data: null,
          settings: defaults,
          state: 'denied',
          message: 'Access denied. Enter a new quota key.',
        })
        const id = generation
        writes = writes
          .then(() => orca.secrets.delete(secret))
          .catch(() => {
            if (id === generation)
              publish({ message: 'Access denied. Could not clear Orca Secrets. Try Forget again.' })
          })
      } else {
        const message =
          error instanceof QuotaError
            ? error.status === 503
              ? 'Waiting for the first server snapshot. Retrying in one minute.'
              : error.message + '. Retrying in one minute.'
            : request.signal.aborted
              ? 'Request timed out. Retrying in one minute.'
              : 'Check the server address and API response. Retrying in one minute.'
        publish({ data: null, settings: defaults, state: 'error', message })
      }
    } finally {
      clearTimeout(timeout)
      if (active === request) active = undefined
    }
    return true
  }

  // Replace both fields in one encrypted record. Never pair a stored key with a panel URL.
  async function replace(url: string, nextKey: string) {
    const previousUrl = snapshot.url
    saved = undefined
    const id = ++generation
    key = ''
    active?.abort()
    active = undefined
    publish({
      url,
      settings: defaults,
      data: null,
      state: 'loading',
      message: 'Updating connection…',
    })
    const write = writes.then(async () => {
      await orca.secrets.delete(secret)
      if (nextKey && id === generation)
        await orca.secrets.set(secret, JSON.stringify({ url, key: nextKey }))
    })
    writes = write.catch(() => {})
    try {
      await write
    } catch {
      if (id === generation)
        publish({
          url: previousUrl || url,
          state: 'setup',
          message: 'Could not update Orca Secrets',
        })
      return false
    }
    if (id !== generation || stopped) return false
    key = nextKey
    if (key) void refresh()
    else publish({ state: 'setup', message: 'Enter a quota key' })
    return true
  }

  try {
    const record = JSON.parse((await orca.secrets.get(secret)) || 'null')
    if (record && typeof record.key === 'string') {
      snapshot.url = normalizeUrl(record.url)
      key = record.key
      if (
        Array.isArray(record.preferences?.low) &&
        record.preferences.low.every((id: unknown) => typeof id === 'string')
      )
        saved = record.preferences
    }
  } catch {
    snapshot.message = 'Could not read Orca Secrets'
  }

  orca.panels.handle('quota.get', () => snapshot)
  orca.panels.handle('quota.connect', ({ url, key }) => {
    try {
      return replace(normalizeUrl(url), key.trim())
    } catch {
      return false
    }
  })
  orca.panels.handle('quota.disconnect', () => replace('', ''))
  orca.panels.handle('quota.refresh', refresh)
  orca.panels.handle('quota.settings', ({ revision, settings }) => {
    if (snapshot.revision !== revision || !snapshot.data) return false
    if (snapshot.state !== 'ready') return false
    apply(snapshot.data, settings)
    return true
  })
  const interval = setInterval(() => void refresh(), 60000)
  stop = () => {
    stopped = true
    active?.abort()
    clearInterval(interval)
    clearTimeout(resetTimer)
    return writes
  }
  if (key) void refresh()
  else publish({})
}
