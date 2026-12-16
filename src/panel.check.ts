import { defineCheck } from 'orca/testing'
import { defaults } from './status'
import type { Snapshot } from './protocol'
import type { Item } from './client'

const base: Item = {
  provider: 'codex',
  scope: 'main',
  window_seconds: 18000,
  observed_at: '2026-12-01T10:00:00Z',
  state: 'fresh',
  reset_at: '2099-01-02T03:04:05Z',
  remaining_percent: 74,
}
const view: Snapshot = {
  url: 'https://quota.example.org',
  revision: 42,
  state: 'ready',
  message: '',
  settings: defaults,
  data: {
    version: 1,
    mode: 'aliases',
    items: [
      { ...base, label: 'Studio' },
      { ...base, label: 'Lab', remaining_percent: 0 },
      {
        ...base,
        provider: 'claude',
        scope: 'sonnet',
        label: 'Studio',
        state: 'stale',
        remaining_percent: 21,
      },
      {
        provider: 'antigravity',
        scope: 'pro',
        label: 'Lab',
        state: 'unavailable',
        remaining_percent: null,
        window_seconds: 0,
      },
    ],
  },
}
function scenario(change: Partial<Snapshot>) {
  return { requests: { 'quota.get': { ...view, ...change } } }
}
export default defineCheck({
  firstRun: { theme: 'light' },
  invalidRecord: { secrets: { connection: 'invalid' } },
  compact: { theme: 'dark', ...scenario({}) },
  settings: scenario({ settingsOpen: true, settingsToken: 1 }),
  aggregate: scenario({
    data: { version: 1, mode: 'aggregate', items: [{ ...base, method: 'mean' }] },
  }),
  longLabels: scenario({
    settings: { ...defaults, details: true },
    data: {
      version: 1,
      mode: 'detailed',
      items: [
        { ...base, label: 'A very long studio account name', email: 'studio@example.org' },
        { ...base, provider: 'custom', label: 'Another development account' },
      ],
    },
  }),
  weighted: {
    theme: 'light',
    ...scenario({
      settings: { ...defaults, details: true, used: true },
      data: { version: 1, mode: 'aggregate', items: [{ ...base, method: 'weighted' }] },
    }),
  },
  denied: scenario({
    data: null,
    state: 'denied',
    message: 'Access denied. Enter a new quota key.',
  }),
  empty: scenario({ data: { version: 1, mode: 'anonymous', items: [] } }),
})
