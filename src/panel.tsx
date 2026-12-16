import {
  atom,
  Badge,
  Button,
  Card,
  EmptyState,
  Slider,
  Callout,
  Heading,
  IconButton,
  Input,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Stack,
  Switch,
  Text,
  type PanelContext,
} from 'orca'
import type { Snapshot } from './protocol'
import type { Item } from './client'
import {
  methodTitle,
  providerTitle,
  reading,
  selected,
  windowId,
  windowTitle,
  type Settings,
} from './status'

const model = atom<Snapshot | null>(null)
const editing = atom(false)
const address = atom('')
const password = atom('')
const error = atom('')
const filters = atom(false)
const preferences = atom(false)

function receive(next: Snapshot) {
  const prior = read(model)
  if (prior && prior.revision >= next.revision) return
  if (
    !prior ||
    prior.url !== next.url ||
    next.state === 'denied' ||
    next.state === 'setup' ||
    (next.state === 'loading' && !next.data)
  ) {
    set(filters, false)
    set(preferences, false)
    set(error, '')
    set(address, next.url)
    set(password, '')
    set(editing, false)
  }
  set(model, next)
}

export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(plugin.on('quota.changed', receive))
  void plugin
    .request('quota.get')
    .then(receive)
    .catch(() => set(error, 'Worker unavailable'))
}

async function connect() {
  const url = read(address)
  const key = read(password)
  set(password, '')
  set(error, '')
  try {
    if (await plugin.request('quota.connect', { url, key })) set(editing, false)
    else set(error, 'Check the HTTPS address and Orca Secrets.')
  } catch {
    set(error, 'Could not save connection')
  }
}

function connection(view: Snapshot) {
  return (
    <Stack gap="sm">
      <Callout icon="plug" title="Your quota server" tone="accent">
        <Text size="sm">
          Use the base URL and client key approved by your operator. Never enter a provider or
          management token.
        </Text>
      </Callout>
      <Input
        label="Server URL"
        value={read(address)}
        placeholder="https://quota.example.org"
        onChange={(value) => {
          set(address, value)
          set(password, '')
          set(error, '')
        }}
      />
      <Input
        label="Quota key"
        type="password"
        value={read(password)}
        placeholder="Enter a new key"
        onChange={(value) => set(password, value)}
      />
      <Text muted size="xs">
        Orca encrypts the connection. Changing the URL clears the key field.
      </Text>
      <Row wrap>
        <Button disabled={!read(address).trim() || !read(password).trim()} onPress={connect}>
          Connect
        </Button>
        {view.url && (
          <Button
            variant="ghost"
            tone="danger"
            onPress={async () => {
              set(password, '')
              set(error, '')
              if (!(await plugin.request('quota.disconnect')))
                set(error, 'Could not forget the connection.')
            }}
          >
            Forget
          </Button>
        )}
      </Row>
    </Stack>
  )
}

function option(value: string) {
  return '_' + value
}

function choices(rows: Item[], title: string, value: (row: Item) => string, label = value) {
  const options = new Map(rows.map((row) => [value(row), label(row)]))
  return [
    { value: option(''), label: title },
    ...Array.from(options, ([value, label]) => ({ value: option(value), label })),
  ]
}

function date(value: string) {
  return new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function entry(row: Item, settings: Settings, byAccount: boolean) {
  const value = reading(row, settings.used, Date.now(), settings)
  const info = settings.details ? [row.name, row.email, row.plan].filter(Boolean).join(' · ') : ''
  return (
    <Stack gap="xs">
      <Row justify="between" wrap>
        <Text weight="medium">
          {byAccount ? windowTitle(row) : row.label || methodTitle(row, settings.used)}
        </Text>
        <Badge tone={value.tone}>{value.text}</Badge>
      </Row>
      {info && (
        <Text size="xs" muted>
          {info}
        </Text>
      )}
      {value.value !== null && (
        <Progress label={settings.used ? 'Used' : 'Remaining'} labelHidden value={value.value} />
      )}
      {value.value === null && !value.expired && (
        <Text muted size="xs">
          No current measurement
        </Text>
      )}
      {value.expired ? (
        <Text size="xs" muted>
          Awaiting new reading
        </Text>
      ) : (
        <Stack gap="xs">
          {row.observed_at && (settings.details || value.stale) && (
            <Text size="xs" muted={!value.stale} tone={value.stale ? 'warning' : 'neutral'}>
              {value.stale ? 'Stale · ' : row.method ? 'Oldest reading ' : 'Measured '}
              {date(row.observed_at)} · <RelativeTime at={Date.parse(row.observed_at)} />
            </Text>
          )}
          {row.reset_at && (
            <Text size="xs" muted>
              {row.method ? 'Earliest reset ' : 'Reset '}
              {settings.details ? (
                date(row.reset_at)
              ) : (
                <RelativeTime at={Date.parse(row.reset_at)} />
              )}
            </Text>
          )}
        </Stack>
      )}
    </Stack>
  )
}

function dashboard(view: Snapshot) {
  const data = view.data!
  const s = view.settings
  const change = async (patch: Partial<Settings>) => {
    set(error, '')
    try {
      const updated = await plugin.request('quota.settings', {
        revision: view.revision,
        settings: { ...s, ...patch },
      })
      if (!updated) set(error, 'Quota changed. Please try that setting again.')
    } catch {
      set(error, 'Could not update preferences.')
    }
  }
  const individual = data.mode !== 'aggregate'
  const byAccount = individual && s.group === 'account'
  const rows = selected(data, s)
  const groups = new Map<string, Item[]>()
  for (const row of rows) {
    const id = JSON.stringify([row.provider, byAccount ? row.label : windowId(row)])
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(row)
  }
  const pool = data.items.filter((row) => !s.provider || row.provider === s.provider)
  const filtered = !!(s.provider || s.window || s.account)
  const clear = () => change({ provider: '', window: '', account: '' })
  const observed = rows.reduce(
    (oldest, r) => (r.observed_at ? Math.min(oldest, Date.parse(r.observed_at)) : oldest),
    Infinity,
  )
  return (
    <Stack gap="sm">
      <Row justify="between" wrap>
        <Row gap="xs">
          <Button size="xs" variant={s.used ? 'ghost' : 'solid'} onPress={() => change({ used: false })}>
            Remaining
          </Button>
          <Button size="xs" variant={s.used ? 'solid' : 'ghost'} onPress={() => change({ used: true })}>
            Used
          </Button>
        </Row>
        <Text muted size="xs">
          {rows.length}{filtered ? ' of ' + data.items.length : ''} {data.items.length === 1 ? 'limit' : 'limits'}
        </Text>
      </Row>
      <Row gap="xs" wrap>
        <Button
          size="xs"
          icon="filter"
          variant={filtered ? 'solid' : 'outline'}
          onPress={() => set(filters, !read(filters))}
        >
          {read(filters) ? 'Hide filters' : 'Filters'}
        </Button>
        <Button
          size="xs"
          icon="layers"
          variant="outline"
          onPress={() => change({ details: !s.details })}
        >
          {s.details ? 'Compact' : 'Details'}
        </Button>
        <IconButton
          size="xs"
          label="Display and alerts"
          tooltip="Display and alerts"
          icon="bell"
          tone={s.notify ? 'accent' : 'neutral'}
          onPress={() => set(preferences, !read(preferences))}
        />
      </Row>
      {read(filters) && (
        <Card>
          <Stack gap="sm">
            <Select
              label="Provider"
              options={choices(
                data.items,
                'All providers',
                (r) => r.provider,
                (r) => providerTitle(r.provider),
              )}
              value={option(s.provider)}
              onChange={(provider) =>
                change({ provider: provider.slice(1), account: '', window: '' })
              }
            />
            {individual && (
              <Select
                label="Account"
                options={choices(pool, 'All accounts', (r) => r.label!)}
                value={option(s.account)}
                onChange={(account) => change({ account: account.slice(1) })}
              />
            )}
            <Select
              label="Window"
              options={choices(pool, 'All windows', windowId, windowTitle)}
              value={option(s.window)}
              onChange={(window) => change({ window: window.slice(1) })}
            />
            {individual && (
              <Button
                variant="ghost"
                size="xs"
                onPress={() => change({ group: byAccount ? 'window' : 'account' })}
              >
                {byAccount ? 'Group by window' : 'Group by account'}
              </Button>
            )}
            {filtered && (
              <Button variant="outline" size="xs" onPress={clear}>
                Clear filters
              </Button>
            )}
          </Stack>
        </Card>
      )}
      {read(preferences) && (
        <Card title="Display and alerts">
          <Stack gap="sm">
            <Text muted size="xs">Server profile · {data.mode}</Text>
            <Text muted size="xs">
              Thresholds always use remaining quota.
            </Text>
            <Slider
              label="Warning (%)"
              min={Math.min(99, s.critical + 1)}
              max={100}
              step={1}
              value={s.warning}
              showValue
              onChange={(warning) =>
                change({ warning, critical: Math.min(s.critical, warning - 1) })
              }
            />
            <Slider
              label="Critical (%)"
              min={0}
              max={Math.max(1, s.warning - 1)}
              step={1}
              value={s.critical}
              showValue
              onChange={(critical) =>
                change({ critical, warning: Math.max(s.warning, critical + 1) })
              }
            />
            <Switch
              label="Low-quota alerts"
              checked={s.notify}
              onChange={(notify) => change({ notify })}
            />
            <Text muted size="xs">
              Notify me when a visible, fresh window reaches the warning threshold. Account details
              stay private.
            </Text>
          </Stack>
        </Card>
      )}
      {!s.details && Number.isFinite(observed) && (
        <Text muted size="xs">
          {rows.length > 1 || !individual ? 'Oldest reading ' : 'Measured '}
          <RelativeTime at={observed} />
        </Text>
      )}
      {!rows.length &&
        (data.items.length ? (
          <EmptyState
            icon="filter"
            title="No matching windows"
            description="Try a different account or time window."
          >
            <Button size="xs" onPress={clear}>
              Show all windows
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            icon="gauge"
            title="No windows yet"
            description="This profile has no readings. Check access with your operator or refresh later."
          />
        ))}
      {Array.from(groups.values(), (group) => (
        <Card
          title={
            providerTitle(group[0].provider) +
            ' · ' +
            (byAccount ? group[0].label : windowTitle(group[0]))
          }
        >
          <Stack gap="md">{group.map((row) => entry(row, s, byAccount))}</Stack>
        </Card>
      ))}
    </Stack>
  )
}

export default function Panel() {
  const view = read(model)
  if (!view) return <Text>{read(error) || 'Loading…'}</Text>
  const show = read(editing) || view.state === 'setup' || view.state === 'denied'
  return (
    <Stack gap="sm">
      <Row justify="between" wrap>
        <Heading>OmniQuota</Heading>
        <Row gap="xs">
          {view.url && view.state !== 'denied' && view.state !== 'setup' && (
            <IconButton
              icon="refresh"
              label="Refresh"
              disabled={view.state === 'loading'}
              onPress={async () => {
                await plugin.request('quota.refresh')
              }}
            />
          )}
          {view.state !== 'setup' && view.state !== 'denied' && (
            <IconButton
              icon={show ? 'close' : 'settings'}
              label="Connection settings"
              onPress={() => {
                set(address, view.url)
                set(password, '')
                set(error, '')
                set(editing, !show)
              }}
            />
          )}
        </Row>
      </Row>
      {view.message && view.message !== 'Connect to OmniQuota' && (
        <Text size="sm" tone={['denied', 'error'].includes(view.state) ? 'warning' : 'neutral'}>
          {view.message}
        </Text>
      )}
      {read(error) && <Text tone="danger">{read(error)}</Text>}
      {show ? connection(view) : view.data ? dashboard(view) : null}
    </Stack>
  )
}
