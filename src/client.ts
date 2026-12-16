export type Item = {
  provider: string
  scope: string
  window_seconds: number
  remaining_percent: number | null
  state: 'fresh' | 'stale' | 'unavailable'
  method?: 'mean' | 'weighted' | 'min' | 'max'
  observed_at?: string
  reset_at?: string
  label?: string
  name?: string
  email?: string
  plan?: string
  status?: string
}
export type QuotaResponse = {
  version: 1
  mode: 'aggregate' | 'anonymous' | 'aliases' | 'detailed'
  items: Item[]
}

export function normalizeUrl(baseUrl: string): string {
  const url = new URL(baseUrl.trim())
  const local =
    ['localhost', '[::1]'].includes(url.hostname) ||
    (/^127\./.test(url.hostname) && /^\d+(\.\d+){3}$/.test(url.hostname))
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    /[?#]/.test(url.href)
  )
    throw Error('Invalid server address')
  return url.href.replace(/\/+$/, '')
}

function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid quota response')
}

export function parseQuota(data: unknown): QuotaResponse {
  const result = data as QuotaResponse
  check(
    result?.version === 1 &&
      ['aggregate', 'anonymous', 'aliases', 'detailed'].includes(result.mode),
  )
  check(Array.isArray(result.items))
  const items = result.items.map((item) => {
    const {
      provider,
      scope,
      window_seconds,
      remaining_percent,
      state,
      observed_at,
      reset_at,
      label,
      name,
      email,
      plan,
      status,
      method,
    } = item
    for (const field of [
      provider,
      scope,
      label,
      name,
      email,
      plan,
      status,
      observed_at,
      reset_at,
    ]) {
      check(field === undefined || typeof field === 'string')
    }
    check(provider && scope && Number.isSafeInteger(window_seconds) && window_seconds >= 0)
    check(['fresh', 'stale', 'unavailable'].includes(state))
    for (const date of [observed_at, reset_at]) {
      check(date === undefined || Number.isFinite(Date.parse(date)))
    }
    check(
      state === 'unavailable'
        ? remaining_percent === null
        : observed_at &&
            typeof remaining_percent === 'number' &&
            remaining_percent >= 0 &&
            remaining_percent <= 100,
    )
    check(
      result.mode === 'aggregate'
        ? method && ['mean', 'weighted', 'min', 'max'].includes(method)
        : label?.trim(),
    )
    // Keep only v1 display fields, even when talking to a newer server.
    const row: Item = { provider, scope, window_seconds, remaining_percent, state }
    if (observed_at) row.observed_at = observed_at
    if (reset_at) row.reset_at = reset_at
    if (result.mode === 'aggregate') row.method = method
    else {
      row.label = label
      if (plan && result.mode !== 'anonymous') row.plan = plan

      if (result.mode === 'detailed') {
        if (status === state) row.status = status
        if (name) row.name = name
        if (email) row.email = email
      }
    }
    return row
  })
  return { version: 1, mode: result.mode, items }
}

export class QuotaError extends Error {
  status: number
  constructor(status: number) {
    super('Quota HTTP ' + status)
    this.status = status
  }
}

export async function fetchQuota(
  baseUrl: string,
  key: string,
  signal: AbortSignal,
): Promise<QuotaResponse> {
  const url = normalizeUrl(baseUrl)
  if (!key || /\s/.test(key)) throw Error('Invalid quota key')
  const response = await fetch(url + '/v1/quota', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
    signal,
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
  })
  if (!response.ok) throw new QuotaError(response.status)
  return parseQuota(await response.json())
}
