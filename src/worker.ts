import { showPanel } from './desktop'
import type { OrcaWorkerApi } from 'orca/worker'
import { type QuotaResponse, fetchQuota, normalizeUrl, QuotaError } from './client'
import { alerts, defaults, indicators, reconcile, type Settings, type StatusItem } from './status'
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
  const pending = new Map<string, { batch: symbol; entry: string }>()
  const windowKey = (entry: string) => entry.slice(entry.indexOf('|') + 1)

  function persist(next: Preferences) {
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
  }

  function apply(data: QuotaResponse, input?: Settings) {
    const prior = saved?.mode === data.mode ? saved : undefined
    if (!prior) pending.clear()
    const settings = reconcile(data, input ?? prior?.settings ?? defaults)
    const { ids, due } = alerts(data, settings, prior?.low ?? [])
    const batch = Symbol()
    let count = 0
    // Keep in-flight windows out of durable history until the desktop confirms delivery.
    for (const k of pending.keys()) if (!due.has(k)) pending.delete(k)
    const low = ids.filter((entry) => {
      const k = windowKey(entry)
      if (!due.has(k)) return true
      const current = pending.get(k)
      if (current) current.entry = entry
      else {
        pending.set(k, { batch, entry })
        count++
      }
      return false
    })
    publish({ data, settings, state: 'ready', message: '' })
    persist({ mode: data.mode, settings, low })
    if (count) {
      const id = generation
      // Keep profile metadata and quota values off the lock screen.
      void orca.host
        .call('notifications.show', {
          title: 'Low quota',
          body:
            count === 1
              ? 'One window is running low. Open OmniQuota for details.'
              : count + ' windows are running low. Open OmniQuota for details.',
        })
        .catch(() => ({ delivered: false }))
        .then(({ delivered }) => {
          if (stopped || id !== generation || !saved?.settings.notify || !key) return
          const entries: string[] = []
          for (const [k, item] of pending) {
            if (item.batch !== batch) continue
            entries.push(item.entry)
            pending.delete(k)
          }
          if (!entries.length) return
          if (delivered) persist({ ...saved, low: [...saved.low, ...entries] })
          else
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
        const items: StatusItem[] = current.data
          ? indicators(current.data, current.settings)
          : [{
              text: current.state === 'setup' ? 'Connect quota' :
                current.state === 'loading' ? 'Quota …' : 'Quota N/A',
              tooltip: current.message,
              tone: current.state === 'denied' || current.state === 'error' ? 'warning' : 'neutral',
            }]
        await Promise.all(Array.from({ length: 8 }, (_, index) => {
          const position = current.settings.position
          const slot = index - (position === 'right' ? 4 : 0)
          const item = position !== 'hidden' && slot >= 0 && slot < 4 ? items[slot] : undefined
          const id = index ? 'quota-' + (index + 1) : 'quota'
          return orca.host.call('statusBar.update', item ? {
            id, ...item, visible: true,
            tooltip: item.tooltip.replace(/\n/g, ' · ').slice(0, 230).replace(/[\uD800-\uDBFF]$/, '') + ' · Click to view details',
          } : { id, visible: false, text: '', tooltip: '' })
        }))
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
        pending.clear()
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
        publish({ data: null, state: 'error', message })
      }
    } finally {
      clearTimeout(timeout)
      if (active === request) active = undefined
    }
    return true
  }

  // Replace both fields in one encrypted record. Never pair a stored key with a panel URL.
  async function replace(url: string, nextKey: string) {
    pending.clear()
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
        if (saved?.settings?.position === 'right' || saved?.settings?.position === 'hidden')
          snapshot.settings = { ...defaults, position: saved.settings.position }
    }
  } catch {
    snapshot.message = 'Could not read Orca Secrets'
  }

  async function reveal(settingsOpen: boolean) {
    publish({ settingsOpen, settingsToken: (snapshot.settingsToken ?? 0) + 1 })
    try {
      await showPanel()
    } catch {
      return 'Open OmniQuota from the right sidebar. The Orca CLI is unavailable.'
    }
  }
  function toggle(field: 'used' | 'details') {
    if (!snapshot.data) return reveal(false)
    apply(snapshot.data, { ...snapshot.settings, [field]: !snapshot.settings[field] })
  }
  orca.commands.register('show', () => reveal(false))
  orca.commands.register('settings', () => reveal(true))
  orca.commands.register('refresh', async () => { if (!key) return reveal(false); await refresh() })
  orca.commands.register('toggle', () => toggle('used'))
  orca.commands.register('compact', () => toggle('details'))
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
