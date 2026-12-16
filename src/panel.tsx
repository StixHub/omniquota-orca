import {
  atom,
  Badge,
  Button,
  Card,
  Heading,
  IconButton,
  Input,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  Stack,
  Switch,
  Text,
  type PanelContext,
} from 'orca'
import type { Snapshot } from './protocol'
import type { Item } from './client'
import { reading, selected, windowId, windowTitle, type Settings } from './status'

const model = atom<Snapshot | null>(null)
const editing = atom(false)
const address = atom('')
const password = atom('')
const error = atom('')
const grouping = atom('window')

function receive(next: Snapshot) {
  const prior = read(model)
  if (prior && prior.revision >= next.revision) return
  if (!prior || prior.url !== next.url || next.state === 'denied') {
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
      <Heading level={3}>Connection</Heading>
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
        Saved in Orca Secrets. Changing the address clears the key.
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
              await plugin.request('quota.disconnect')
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
  const value = reading(row, settings.used, Date.now())
  const info = settings.details ? [row.name, row.email, row.plan].filter(Boolean).join(' · ') : ''
  return (
    <Stack gap="xs">
      <Row justify="between" wrap>
        <Text weight="medium">{byAccount ? windowTitle(row) : row.label || 'Mean'}</Text>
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
      {value.expired ? (
        <Text size="xs" muted>
          Awaiting new reading
        </Text>
      ) : (
        <Stack gap="xs">
          {row.observed_at && (
            <Text size="xs" muted={!value.stale} tone={value.stale ? 'warning' : 'neutral'}>
              {value.stale ? 'Stale · ' : 'Measured '}
              {date(row.observed_at)} · <RelativeTime at={Date.parse(row.observed_at)} />
            </Text>
          )}
          {row.reset_at && (
            <Text size="xs" muted>
              {row.method ? 'Earliest reset ' : 'Reset '}
              {date(row.reset_at)}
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
    await plugin.request('quota.settings', {
      revision: view.revision,
      settings: { ...s, ...patch },
    })
  }
  const individual = data.mode !== 'aggregate'
  const byAccount = individual && read(grouping) === 'account'
  const rows = selected(data, s)
  const groups = new Map<string, Item[]>()
  for (const row of rows) {
    const id = JSON.stringify([row.provider, byAccount ? row.label : windowId(row)])
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(row)
  }
  const pool = data.items.filter((row) => !s.provider || row.provider === s.provider)
  return (
    <Stack gap="sm">
      <Row justify="between" wrap>
        <Badge>{data.mode}</Badge>
        <Switch label="Show used" checked={s.used} onChange={(used) => change({ used })} />
      </Row>
      <Select
        label="Provider"
        labelHidden
        options={choices(data.items, 'All providers', (r) => r.provider)}
        value={option(s.provider)}
        onChange={(provider) => change({ provider: provider.slice(1), account: '', window: '' })}
      />
      <Select
        label="Window"
        labelHidden
        options={choices(pool, 'All windows', windowId, windowTitle)}
        value={option(s.window)}
        onChange={(window) => change({ window: window.slice(1) })}
      />
      {individual && (
        <Select
          label="Account"
          labelHidden
          options={choices(pool, 'All accounts', (r) => r.label!)}
          value={option(s.account)}
          onChange={(account) => change({ account: account.slice(1) })}
        />
      )}
      {individual && (
        <Row justify="between" wrap>
          <Button
            variant="ghost"
            size="xs"
            onPress={() => set(grouping, byAccount ? 'window' : 'account')}
          >
            {byAccount ? 'Group by window' : 'Group by account'}
          </Button>
          <Switch label="Details" checked={s.details} onChange={(details) => change({ details })} />
        </Row>
      )}
      <Separator />
      <Text muted size="xs">
        {s.used ? 'Used' : 'Remaining'} · {rows.length} of {data.items.length}
      </Text>
      {!rows.length && <Text muted>No matching quota</Text>}
      {!rows.length && data.items.length > 0 && (
        <Button onPress={() => change({ provider: '', window: '', account: '' })}>
          Clear filters
        </Button>
      )}
      {Array.from(groups.values(), (group) => (
        <Card
          title={group[0].provider + ' · ' + (byAccount ? group[0].label : windowTitle(group[0]))}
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
      <Row justify="between">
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
      {view.message && (
        <Text size="sm" tone={['denied', 'error'].includes(view.state) ? 'warning' : 'neutral'}>
          {view.message}
        </Text>
      )}
      {read(error) && <Text tone="danger">{read(error)}</Text>}
      {show ? connection(view) : view.data ? dashboard(view) : null}
    </Stack>
  )
}
