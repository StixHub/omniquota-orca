import type { Item, QuotaResponse } from './client'

export type Settings = {
  provider: string
  window: string
  account: string
  style: keyof typeof styles | 'custom'
  position: 'left' | 'right' | 'hidden'
  color: 'native' | 'adaptive' | 'always' | 'mono'
  icon: boolean
  showProvider: boolean
  showLimit: boolean
  percentage: boolean
  meter: boolean
  grouped: boolean
  selection: 'auto' | 'pinned' | 'all'
  pin: string
  countdown: boolean
  used: boolean
  details: boolean
  group: 'window' | 'account'
  warning: number
  critical: number
  notify: boolean
}
export const styles = {
  minimal: 'Minimal', compact: 'Compact', provider: 'Provider', extended: 'Extended',
  visual: 'Visual', countdown: 'Countdown', detailed: 'Detailed',
}

export function preset(style: keyof typeof styles) {
  return {
    style, icon: true, percentage: style !== 'countdown', meter: style === 'visual',
    showProvider: ['provider', 'extended', 'detailed'].includes(style),
    showLimit: style === 'detailed',
    countdown: ['compact', 'extended', 'countdown', 'detailed'].includes(style),
  }
}

export const defaults: Settings = {
  provider: '',
  window: '',
  account: '',
  ...preset('compact'),
  position: 'left',
  color: 'adaptive',
  grouped: false,
  selection: 'auto',
  pin: '',
  used: false,
  details: false,
  group: 'window',
  warning: 20,
  critical: 10,
  notify: false,
}

const providers = new Map([
  ['opencode-go', 'OpenCode Go'],
  ['codex', 'Codex'],
  ['claude', 'Claude'],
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

// Keep the identity compatible with previously persisted alert keys.
export function pinId(item: Item): string {
  return JSON.stringify([item.provider, item.label, item.method, windowId(item)])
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
  if (item.scope === 'monthly') return 'Monthly'
  if (item.scope === 'main') {
    if (item.window_seconds === 604800) return 'Weekly'
    if (item.window_seconds === 86400) return 'Daily'
    if (item.window_seconds === 18000) return '5h'
    return item.window_seconds ? duration(item.window_seconds) : 'Quota'
  }
  const scope =
    (scopes.get(item.provider + '/' + item.scope) ?? item.scope)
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
  if (input.style === 'custom') {
    s.style = 'custom'
    for (const field of ['percentage','showProvider','showLimit','meter','countdown'] as const)
      if (typeof input[field] === 'boolean') s[field] = input[field]
    if (!s.percentage && !s.countdown && !s.meter) s.percentage = true
  } else {
    const style = input.style && Object.hasOwn(styles, input.style) ? input.style :
      input.style === undefined && s.details ? 'detailed' : 'compact'
    Object.assign(s, preset(style))
    if (input.countdown === false && style !== 'countdown') s.countdown = false
  }
  s.grouped = input.grouped === true
  s.icon = input.icon !== false
  if (input.position === 'right' || input.position === 'hidden') s.position = input.position
  if (input.color === 'native' || input.color === 'mono' || input.color === 'always') s.color = input.color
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
  if (input.pin && selected(data, s).some((item) => pinId(item) === input.pin)) s.pin = input.pin
  if (input.selection === 'all' || (input.selection === 'pinned' && s.pin))
    s.selection = input.selection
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
function countdown(ms: number) {
  const minutes = Math.ceil(ms / 60000)
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return Math.floor(hours / 24) + 'd ' + (hours % 24) + 'h'
  return (hours ? hours + 'h ' : '') + (minutes % 60) + 'm'
}

function limit(text: string, length: number) {
  if (text.length <= length) return text
  return text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

function formatRow(row: Item, settings: Settings, now: number): StatusItem {
  const remaining = reading(row, false, now, settings)
  const used = reading(row, true, now, settings)
  const value = settings.used ? used : remaining
  const provider = limit(providerTitle(row.provider), 24)
  const window = limit(windowTitle(row), 36)
  const reset = row.reset_at && new Date(row.reset_at)
  const fields = settings.style === 'custom' ? settings : preset(settings.style)
  const time = fields.countdown && settings.countdown && value.value !== null && reset
    ? countdown(reset.getTime() - now) : ''
  const filled = value.value === null ? 0 : Math.round(value.value / 20)
  const meter = fields.meter && value.value !== null ? '▰'.repeat(filled) + '▱'.repeat(5-filled) : ''
  const numbers = [meter, (fields.percentage || (!time && !meter)) && value.text,
    value.stale && 'stale', time].filter(Boolean).join(' ')
  const label = [fields.showProvider && provider, fields.showLimit && window].filter(Boolean).join(' ')
  const text = label ? limit(label, 60 - numbers.length) + ' ' + numbers : numbers
  const state = value.expired ? 'Awaiting measurement after reset' : row.state
  const tooltip = [
    [provider, window, limit(row.label || (row.method === 'mean' ? '' : methodTitle(row)), 32)].filter(Boolean).join(' · '),
    used.text + ' used · ' + remaining.text + ' remaining',
    (row.method ? 'Earliest reset ' : 'Reset ') + (reset ? reset.toLocaleString() : 'unknown'),
    [state, row.observed_at && 'Measured ' + new Date(row.observed_at).toLocaleString()]
      .filter(Boolean).join(' · '),
  ].join('\n')
  return { text, tooltip: limit(tooltip, 256), tone: value.tone }
}

export function formatStatuses(
  response: QuotaResponse,
  settings: Settings,
  now = Date.now(),
): StatusItem[] {
  const rows = selected(response, settings)
  if (!rows.length) return [{ text: 'Quota N/A', tooltip: 'No matching quota', tone: 'neutral' }]
  if (settings.selection === 'all')
    return rows.slice(0, 4).map((row) => formatRow(row, settings, now))
  if (settings.selection === 'pinned') {
    const pinned = rows.find((row) => pinId(row) === settings.pin)
    if (pinned) return [formatRow(pinned, settings, now)]
  }
  // Prefer fresh measurements, then stale ones. Keep server order for ties.
  let best = rows[0]
  let score = Infinity
  for (const row of rows) {
    const value = reading(row, false, now, settings)
    if (value.value === null) continue
    const rank = value.value + (value.stale ? 101 : 0)
    if (rank < score) {
      best = row
      score = rank
    }
  }
  return [formatRow(best, settings, now)]
}

// Orca fixes alignment and icon contributions at registration. A text glyph can
// be switched off without leaving the previous icon behind on the host.
export function indicators(response: QuotaResponse, settings: Settings, now = Date.now()) {
  const combined = settings.grouped && settings.selection === 'all' && selected(response, settings).length > 1
  const values = formatStatuses(response, combined ? {...settings, style: 'minimal'} : settings, now)
  const visible = settings.grouped && values.length > 1 ? [{
    text: values.map(v => v.text).join(' · '),
    tooltip: values.map(v => v.tooltip.split('\n')[0] + ' ' + v.text).join(' · '),
    tone: values.find(v => v.tone === 'danger')?.tone ?? values.find(v => v.tone === 'warning')?.tone ??
      (values.every(v => v.tone === 'success') ? 'success' : 'neutral'),
  }] : values
  return visible.map((v): StatusItem => ({
    ...v, text: limit((settings.icon ? '◴ ' : '') + v.text, 64),
    tone: settings.color === 'native' || settings.color === 'mono' ||
      (settings.color === 'adaptive' && v.tone === 'success') ? 'neutral' : v.tone,
  }))
}

export function formatStatus(
  response: QuotaResponse,
  settings: Settings,
  now = Date.now(),
): StatusItem {
  return formatStatuses(response, settings, now)[0]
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
    const id = pinId(row)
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
