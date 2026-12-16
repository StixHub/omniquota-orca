import type { QuotaResponse } from './client'
import type { Settings } from './status'

export type Snapshot = {
  revision: number
  settingsToken?: number
  settingsOpen?: boolean
  url: string
  settings: Settings
  state: 'setup' | 'loading' | 'ready' | 'denied' | 'error'
  data: QuotaResponse | null
  message: string
}
declare module 'orca' {
  interface PluginRequests {
    'quota.get': { output: Snapshot }
    'quota.connect': { input: { url: string; key: string }; output: boolean }
    'quota.disconnect': { output: boolean }
    'quota.refresh': { output: boolean }
    'quota.settings': { input: { revision: number; settings: Settings }; output: boolean }
  }
  interface PluginPanelEvents {
    'quota.changed': Snapshot
  }
}
