import {
  atom,
  Badge,
  Box,
  Grid,
  Image,
  Separator,
  Button,
  Card,
  Collapsible,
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
import { providerIcon } from './icons'
import type { Snapshot } from './protocol'
import type { Item } from './client'
import {
  indicators, preset, styles,
  methodTitle,
  pinId,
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
const lastSettingsToken = atom<number | null>(null)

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
  if (
    next.settingsOpen !== undefined &&
    next.settingsToken !== undefined &&
    next.settingsToken !== read(lastSettingsToken)
  ) {
    set(lastSettingsToken, next.settingsToken)
    set(preferences, next.settingsOpen)
    set(editing, false)
    set(password, '')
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

function entry(row: Item, settings: Settings, title: string) {
  const value = reading(row, settings.used, Date.now(), settings)
  const showObserved = row.observed_at && (settings.details || value.stale)
  const info = settings.details ? [row.name, row.email, row.plan].filter(Boolean).join(' · ') : ''
  return (
    <Stack gap="xs">
      <Row justify="between" gap="xs" wrap>
        <Box grow minWidth={0}>
          <Text weight="medium" size="sm">
            {title}
          </Text>
        </Box>
        <Badge tone={settings.color === 'mono' ? 'neutral' : value.tone}>{value.text}</Badge>
      </Row>
      {value.value !== null && (
        <Progress label={settings.used ? 'Used' : 'Remaining'} labelHidden value={value.value} />
      )}
      {!!info && (
        <Text size="xs" muted>
          {info}
        </Text>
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
      ) : showObserved || row.reset_at ? (
        <Stack gap="xs">
          {showObserved && row.observed_at && (
            <Text size="xs" muted={!value.stale} tone={value.stale ? 'warning' : 'neutral'}>
              {value.stale ? 'Stale · ' : row.method ? 'Oldest reading ' : 'Measured '}
              {date(row.observed_at)} · <RelativeTime at={Date.parse(row.observed_at)} />
            </Text>
          )}
          {row.reset_at && (
            <Text size="xs" muted>
              {row.method ? 'Earliest reset ' : 'Reset '}
              <RelativeTime at={Date.parse(row.reset_at)} format="short" />
              {settings.details && ' · ' + date(row.reset_at)}
            </Text>
          )}
        </Stack>
      ) : null}
    </Stack>
  )
}

function providerCard(provider: string, rows: Item[], settings: Settings, byAccount: boolean) {
  const icon = providerIcon(provider)
  const groups = new Map<string, Item[]>()
  for (const row of rows) {
    const id = byAccount ? row.label! : windowId(row)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(row)
  }
  return (
    <Box background="card" border radius="md" padding="sm" gap="sm" minWidth={0}>
      <Row gap="sm" align="center">
        {icon && <Image src={icon} alt="" size="xs" fit="contain" />}
        <Box grow minWidth={0}>
          <Text weight="semibold">{providerTitle(provider)}</Text>
        </Box>
      </Row>
      {Array.from(groups.values(), (group, index) => {
        const first = group[0]
        const singleAggregate = first.method && group.length === 1
        return (
          <Stack gap="sm">
            {index > 0 && <Separator />}
            {!singleAggregate && (
              <Text muted size="xs" weight="medium">
                {byAccount ? first.label : windowTitle(first)}
              </Text>
            )}
            {group.map((row) => {
              if (byAccount) return entry(row, settings, windowTitle(row))
              if (row.label) return entry(row, settings, row.label)
              const method = methodTitle(row, settings.used)
              const title =
                row.method === 'mean' ? windowTitle(row) : windowTitle(row) + ' · ' + method
              return entry(row, settings, singleAggregate ? title : method)
            })}
          </Stack>
        )
      })}
    </Box>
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
  const providers = new Map<string, Item[]>()
  for (const row of rows) {
    if (!providers.has(row.provider)) providers.set(row.provider, [])
    providers.get(row.provider)!.push(row)
  }
  const pool = data.items.filter((row) => !s.provider || row.provider === s.provider)
  const filtered = !!(s.provider || s.window || s.account)
  const clear = () => change({ provider: '', window: '', account: '' })
  const observed = rows.reduce(
    (oldest, r) => (r.observed_at ? Math.min(oldest, Date.parse(r.observed_at)) : oldest),
    Infinity,
  )
  if (read(preferences)) {
    const preview = indicators(data, s)
    const toggle = (field: 'showProvider' | 'showLimit' | 'percentage' | 'meter' | 'countdown', label: string) => (
      <Switch label={label} checked={s[field]}
        disabled={s[field] && ['percentage','meter','countdown'].includes(field) &&
          [s.percentage,s.meter,s.countdown].filter(Boolean).length === 1}
        onChange={v => change({style: 'custom', [field]: v})} />
    )
    const pins = new Map(
      rows.map((row) => [
        pinId(row),
        [providerTitle(row.provider), row.label, windowTitle(row), methodTitle(row, s.used)]
          .filter(Boolean)
          .join(' · '),
      ]),
    )
    return (
      <Stack gap="sm">
        <Card title="Status bar">
          <Stack gap="sm">
            <Box background="muted" radius="md" padding="sm" gap="xs">
              <Text size="xs" muted>Preview</Text>
              <Row gap="sm" justify={s.position === 'right' ? 'end' : 'start'} wrap>
                {s.position === 'hidden' ? <Text size="sm" muted>Hidden · Open from the sidebar</Text> :
                  preview.map(item => <Text size="sm" tone={item.tone} weight="medium">{item.text}</Text>)}
              </Row>
            </Box>
            <Select label="Position" options={[
              { value:'left', label:'Left' }, { value:'right', label:'Right' }, { value:'hidden', label:'Hidden' }
            ]} value={s.position} onChange={position => change({position: position as Settings['position']})} />
            <Select label="Style" options={[
              ...Object.entries(styles).map(([value,label]) => ({value,label})),
              {value:'custom',label:'Custom'},
            ]} value={s.style} onChange={style => change(style==='custom' ? {style} : preset(style as keyof typeof styles))} />
            <Select label="Color" options={[
              {value:'native',label:'Native'}, {value:'adaptive',label:'Adaptive'},
              {value:'always',label:'Always colored'}, {value:'mono',label:'Monochrome'},
            ]} value={s.color} onChange={color => change({color: color as Settings['color']})} />
            <Collapsible title="Customize indicator" defaultOpen={s.style === 'custom'}>
              <Stack gap="sm">
                <Switch label="Show icon" checked={s.icon} onChange={icon=>change({icon})} />
                {toggle('showProvider','Provider name')}
                {toggle('showLimit','Limit name')}
                {toggle('percentage','Percentage')}
                {toggle('meter','Visual meter')}
              </Stack>
            </Collapsible>
            {toggle('countdown','Reset countdown')}
            <Select
              label="Limits"
              options={[
                { value: 'auto', label: 'Automatic' },
                { value: 'pinned', label: 'Pinned', disabled: !pins.size },
                { value: 'all', label: 'All visible (up to 4)' },
              ]}
              value={s.selection}
              onChange={(selection) =>
                change({
                  selection: selection as Settings['selection'],
                  pin:
                    selection === 'pinned' && rows.length
                      ? pins.has(s.pin)
                        ? s.pin
                        : pinId(rows[0])
                      : '',
                })
              }
            />
            {s.selection === 'auto' && (
              <Text muted size="xs">
                Shows the lowest remaining quota, preferring fresh readings.
              </Text>
            )}
            {s.selection === 'pinned' && pins.size > 0 && (
              <Select
                label="Pinned limit"
                options={Array.from(pins, ([value, label]) => ({ value, label }))}
                value={s.pin}
                onChange={(pin) => change({ pin })}
              />
            )}
            {s.selection === 'all' && (
              <Switch label="Combine percentages" checked={s.grouped} onChange={grouped=>change({grouped})} />
            )}
          </Stack>
        </Card>
        <Card title="Alerts">
          <Stack gap="sm">
            <Text muted size="xs">
              Server profile · {data.mode}
            </Text>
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
        <Button
          variant="outline"
          icon="plug"
          onPress={() => {
            set(address, view.url)
            set(password, '')
            set(error, '')
            set(editing, true)
          }}
        >
          Connection settings
        </Button>
      </Stack>
    )
  }
  return (
    <Stack gap="sm">
      <Row justify="between" gap="xs" wrap>
        <Row gap="xs" wrap>
          <Button
            size="sm"
            variant={s.used ? 'ghost' : 'solid'}
            onPress={() => change({ used: false })}
          >
            Remaining
          </Button>
          <Button
            size="sm"
            variant={s.used ? 'solid' : 'ghost'}
            onPress={() => change({ used: true })}
          >
            Used
          </Button>
        </Row>
        <Row gap="xs" wrap>
          <Button size="sm" variant="ghost" onPress={() => change({ details: !s.details })}>
            {s.details ? 'Compact' : 'Details'}
          </Button>
          {(data.items.length > 1 || filtered) && (
            <IconButton
              label="Filters"
              icon="filter"
              tone={filtered ? 'accent' : 'neutral'}
              variant={read(filters) || filtered ? 'solid' : 'ghost'}
              onPress={() => set(filters, !read(filters))}
            />
          )}
        </Row>
      </Row>
      {filtered && (
        <Row justify="between" wrap>
          <Text muted size="xs">
            {rows.length} of {data.items.length} limits
          </Text>
          <Button variant="ghost" size="xs" onPress={clear}>
            Clear filters
          </Button>
        </Row>
      )}
      {read(filters) && (data.items.length > 1 || filtered) && (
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
      {providers.size > 0 && (
        <Grid minItemWidth="md" gap="sm">
          {Array.from(providers, ([provider, items]) =>
            providerCard(provider, items, s, byAccount),
          )}
        </Grid>
      )}
    </Stack>
  )
}

export default function Panel() {
  const view = read(model)
  if (!view) return <Text>{read(error) || 'Loading…'}</Text>
  const settings = read(preferences) && !!view.data
  const show = read(editing) || view.state === 'setup' || view.state === 'denied'
  return (
    <Stack gap="sm">
      <Row justify="between" wrap>
        <Heading>{show ? 'Connection' : settings ? 'Settings' : 'OmniQuota'}</Heading>
        <Row gap="xs">
          {!settings && !show && !!view.url && (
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
              icon={show || settings ? 'close' : 'settings'}
              label={
                show
                  ? 'Close connection'
                  : settings
                    ? 'Close settings'
                    : view.data
                      ? 'Settings'
                      : 'Connection settings'
              }
              onPress={() => {
                set(address, view.url)
                set(password, '')
                set(error, '')
                if (show) set(editing, false)
                else if (view.data) set(preferences, !settings)
                else set(editing, true)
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
