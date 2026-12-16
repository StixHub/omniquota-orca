import type { Item, QuotaResponse } from './client'

export type Settings = {
  provider: string
  window: string
  account: string
  used: boolean
  details: boolean
}
export const defaults: Settings = {
  provider: '',
  window: '',
  account: '',
  used: false,
  details: false,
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

export function windowTitle(item: Item) {
  return item.scope + ' · ' + duration(item.window_seconds)
}

export function selected(response: QuotaResponse, settings: Settings) {
  return response.items.filter(
    (item) =>
      (!settings.provider || item.provider === settings.provider) &&
      (!settings.window || windowId(item) === settings.window) &&
      (!settings.account || item.label === settings.account),
  )
}

export function reading(item: Item, used: boolean, now: number) {
  const expired = !!item.reset_at && Date.parse(item.reset_at) <= now
  const stale = item.state === 'stale'
  const remaining = item.remaining_percent
  if (
    expired ||
    remaining === null ||
    item.state === 'unavailable' ||
    (stale && item.method === 'mean')
  )
    return { text: 'N/A', value: null, expired, stale: false, tone: 'neutral' as const }
  const value = used ? 100 - remaining : remaining
  const tone = stale
    ? 'warning'
    : remaining <= 10
      ? 'danger'
      : remaining <= 25
        ? 'warning'
        : 'success'
  return { text: Number(value.toFixed(2)) + '%', value, expired, stale, tone } as const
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
  const values = rows.map((row) => reading(row, settings.used, now))
  const tooltip = rows
    .map((row, i) =>
      [
        row.provider,
        row.label || 'Mean',
        windowTitle(row),
        values[i].text,
        metric,
        values[i].stale ? '(stale)' : '',
      ]
        .join(' ')
        .trim(),
    )
    .join('\n')
  const prefix = response.mode === 'aggregate' ? 'Mean ' : ''
  const shown = values
    .slice(0, 2)
    .map((v) => v.text + (v.stale ? ' stale' : ''))
    .join(' · ')
  const extra = rows.length > 2 ? ' +' + (rows.length - 2) : ''
  const moreStale = values.slice(2).some((v) => v.stale) ? ' (incl. stale)' : ''
  const tone =
    values.length === 1
      ? values[0].tone
      : values.some((v) => v.value === null || v.stale)
        ? 'warning'
        : values.some((v) => v.tone === 'danger')
          ? 'danger'
          : 'neutral'
  return { text: prefix + shown + ' ' + metric + extra + moreStale, tooltip, tone }
}
