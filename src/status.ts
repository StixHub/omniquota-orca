import type { Item, QuotaResponse } from './client'

export type Settings = {
  provider: string
  window: string
  account: string
  used: boolean
  details: boolean
  group: 'window' | 'account'
  warning: number
  critical: number
  notify: boolean
}
export const defaults: Settings = {
  provider: '',
  window: '',
  account: '',
  used: false,
  details: false,
  group: 'window',
  warning: 25,
  critical: 10,
  notify: false,
}

const providers = new Map([
  ['codex', 'Codex'],
  ['claude', 'Claude'],
  ['gemini', 'Gemini'],
  ['antigravity', 'Antigravity'],
])
export function providerTitle(id: string) {
  return providers.get(id) ?? id
}

export function methodTitle(item: Item, used = false) {
  if (used && item.method === 'min') return 'Maximum used'
  if (used && item.method === 'max') return 'Minimum used'
  return item.method
    ? { mean: 'Mean', weighted: 'Weighted mean', min: 'Minimum', max: 'Maximum' }[item.method]
    : ''
}

export function duration(seconds: number) {
  if (!seconds) return 'Unknown window'
  for (const [unit, suffix] of [
    [86400, 'd'],
    [3600, 'h'],
    [60, 'm'],
  ] as const)
    if (seconds % unit === 0) return seconds / unit + suffix
  return seconds + 's'
}

export function windowId(item: Item) {
  return JSON.stringify([item.scope, item.window_seconds])
}

const scopes = new Map([
  ['codex/spark', 'Spark'],
  ['codex/code-review', 'Code review'],
  ['claude/opus', 'Opus'],
  ['claude/sonnet', 'Sonnet'],
  ['claude/oauth-apps', 'OAuth apps'],
  ['claude/fable', 'Fable'],
  ['claude/cowork', 'Cowork'],
])
export function windowTitle(item: Item) {
  const scope =
    item.scope === 'main' ? 'Main' : (scopes.get(item.provider + '/' + item.scope) ?? item.scope)
  return scope + ' · ' + duration(item.window_seconds)
}

export function selected(response: QuotaResponse, settings: Settings) {
  return response.items.filter(
    (item) =>
      (!settings.provider || item.provider === settings.provider) &&
      (!settings.window || windowId(item) === settings.window) &&
      (!settings.account || item.label === settings.account),
  )
}

// Only restore selectors that the current response still discloses.
export function reconcile(data: QuotaResponse, input: Partial<Settings> | null): Settings {
  const s = { ...defaults }
  if (!input) return s
  for (const field of ['used', 'details', 'notify'] as const) s[field] = input[field] === true
  const { critical, warning } = input
  if (
    typeof critical === 'number' &&
    typeof warning === 'number' &&
    Number.isInteger(critical) &&
    Number.isInteger(warning) &&
    critical >= 0 &&
    critical < warning &&
    warning <= 100
  ) {
    s.critical = critical
    s.warning = warning
  }
  if (data.mode !== 'aggregate' && input.group === 'account') s.group = 'account'
  if (input.provider && data.items.some((r) => r.provider === input.provider))
    s.provider = input.provider
  const pool = selected(data, s)
  if (input.account && pool.some((r) => r.label === input.account)) s.account = input.account
  if (input.window && pool.some((r) => windowId(r) === input.window)) s.window = input.window
  if (
    (input.provider && !s.provider) ||
    (input.account && !s.account) ||
    (input.window && !s.window)
  ) {
    // A vanished filter must not silently expand the audience for alerts.
    s.notify = false
  }
  return s
}

export function reading(item: Item, used: boolean, now: number, settings = defaults) {
  const expired = !!item.reset_at && Date.parse(item.reset_at) <= now
  const stale = item.state === 'stale'
  const remaining = item.remaining_percent
  if (expired || remaining === null || item.state === 'unavailable' || (stale && item.method))
    return { text: 'N/A', value: null, expired, stale: false, tone: 'neutral' as const }
  const value = used ? 100 - remaining : remaining
  const tone = stale
    ? 'warning'
    : remaining <= settings.critical
      ? 'danger'
      : remaining <= settings.warning
        ? 'warning'
        : 'success'
  const text =
    value > 0 && value < 0.01
      ? '<0.01%'
      : value < 100 && value > 99.99
        ? '>99.99%'
        : Number(value.toFixed(2)) + '%'
  return { text, value, expired, stale, tone } as const
}

export type StatusItem = {
  text: string
  tooltip: string
  tone: 'neutral' | 'warning' | 'danger' | 'success'
}
export function formatStatus(
  response: QuotaResponse,
  settings: Settings,
  now = Date.now(),
): StatusItem {
  const rows = selected(response, settings)
  const metric = settings.used ? 'used' : 'left'
  if (!rows.length) return { text: 'Quota N/A', tooltip: 'No matching quota', tone: 'neutral' }
  const values = rows.map((row) => reading(row, settings.used, now, settings))
  const tooltip = rows
    .map((row, i) => {
      const v = values[i]
      return [
        providerTitle(row.provider),
        row.label || methodTitle(row, settings.used),
        windowTitle(row),
        v.text,
        metric,
        v.stale ? '(stale)' : v.expired ? '(awaiting measurement)' : '',
        row.observed_at ? '· Measured ' + new Date(row.observed_at).toLocaleString() : '',
        row.reset_at && !v.expired
          ? (row.method ? '· Earliest reset ' : '· Reset ') +
            new Date(row.reset_at).toLocaleString()
          : '',
      ]
        .filter(Boolean)
        .join(' ')
    })
    .join('\n')
  const shown = values
    .slice(0, 2)
    .map((v, i) => {
      const row = rows[i]
      const label = settings.details
        ? providerTitle(row.provider) + ' ' + duration(row.window_seconds) + ' '
        : ''
      return label + v.text + (v.stale ? ' stale' : '')
    })
    .join(' · ')
  const prefix =
    response.mode === 'aggregate'
      ? methodTitle(rows[0], settings.used).replace(/ used$/, '') + ' '
      : ''
  const extra = rows.length > 2 ? ' +' + (rows.length - 2) : ''
  const moreStale = values.slice(2).some((v) => v.stale) ? ' (incl. stale)' : ''
  const tone = values.some((v) => v.tone === 'danger')
    ? 'danger'
    : values.some((v) => v.tone === 'warning')
      ? 'warning'
      : values.length === 1
        ? values[0].tone
        : 'neutral'
  return { text: prefix + shown + ' ' + metric + extra + moreStale, tooltip, tone }
}

// Remember low windows through transient stale or missing measurements.
// A fresh recovery or a new reset cycle makes a window eligible again.
export function alerts(data: QuotaResponse, s: Settings, previous: string[], now = Date.now()) {
  // A missing reset or a revised estimate does not by itself start a new cycle.
  const active = new Map<string, number>()
  for (const entry of previous) {
    const split = entry.indexOf('|')
    const reset = Number(entry.slice(0, split))
    if (split > 0 && Number.isFinite(reset) && (!reset || Math.abs(reset) > now)) active.set(entry.slice(split + 1), reset)
  }
  const next = new Map<string, number>()
  const due = new Set<string>()
  const missing = new Map(active)
  const visible = new Set(selected(data, s))
  for (const row of data.items) {
    if (!s.notify) break
    const id = JSON.stringify([row.provider, row.label, row.method, windowId(row)])
    missing.delete(id)
    const v = reading(row, false, now, s)
    if (v.stale || v.value === null) {
      if (active.has(id)) next.set(id, active.get(id)!)
    } else if (v.value <= s.warning && !next.has(id)) {
      if (active.has(id) || visible.has(row))
        next.set(id, row.reset_at ? Date.parse(row.reset_at) : Math.max(0, active.get(id) ?? 0))
      if (!active.has(id) && visible.has(row)) due.add(id)
    }
  }
  // Positive timestamps are provider resets. Negative ones expire orphaned
  // entries after a day without turning the deadline into a provider reset.
  if (s.notify) {
    for (const [id, reset] of missing) next.set(id, reset || -(now + 86_400_000))
  }
  const ids = Array.from(next, ([id, reset]) => reset + '|' + id)
  return { count: due.size, ids, due }
}
