# OmniQuota for Orca

A sidebar and desktop status item for the OmniQuota v1 API. See subscription
quota across providers, accounts and time windows without opening a management
console. The plugin cannot manage accounts or expand a server profile.

## Connect

Use Orca Desktop 1.4.248 or later. To try a trusted checkout, use Orca's local
plugin folder workflow and select the directory containing `orca-plugin.json`.
Review the trusted worker grant first. The Node worker runs with your OS user's
access. Its only requested Orca capability is `secrets:own`.

1. Open **OmniQuota** in the sidebar. Enter the server base URL, for example
   `https://quota.example.org`. A path prefix is allowed. Omit `/v1/quota`.
2. Enter a separate, quota-only profile key from the server operator and press
   **Connect**. Never enter a provider credential or management token.
3. Choose a provider, window and account to narrow the panel and status bar.
   **Show used** displays 100 minus the remaining percentage. **Details** reveals
   optional name, email and plan fields when available. Group by window or account.
   Filters are shared by open panels for the worker session and reset on reconnect.
4. Use **Connection settings** to replace the connection or **Forget** to delete
   it. Editing the URL clears the key input. Until you press Connect the current
   connection stays active.

The worker stores the URL and its key together in an encrypted Orca secret.
The saved key never returns to the panel. Reads use GET with Bearer authentication,
a 10-second timeout, no redirects and no response cache. HTTPS is required
except for local tests on localhost, 127.0.0.0/8 or [::1]. Do not put credentials
in a URL. Polling runs every minute while enabled, including when the sidebar is
closed. Refresh requests do not overlap. On 401 or 403 the worker drops readings,
filters and credentials and stops polling until reconnected. Other errors clear
readings and retry next minute.

## Reading the numbers

- `80% · 20% left +1` shows the first two matching rows in server order and one
  more row. Hover for the provider, account or mean, scope and window breakdown.
  Multiple percentages are never added. Select one row for a single status.
- **Mean** is the server's arithmetic mean across permitted accounts for one
  provider, scope and duration. **Earliest reset** applies to one contributing
  window. Individual profiles use server-provided anonymous labels or aliases.
- **0% left** means exhausted. **N/A** means unavailable or awaiting a new
  measurement after reset. Zero seconds means an unknown window. A **stale**
  individual reading remains visible until its known reset. Times use the local
  timezone and the observation timestamp from the server.

## Local development

Use Node 24+ and the Orca CLI on PATH. No bundled libraries or build artifacts
are required. The build script generates SDK declarations in ignored `.orca/`
and runs TypeScript 5.9.3 via npx. Orca transpiles the sources at load time.

```sh
npm test
npm run verify
```

The first command runs standalone client and status tests using synthetic data
and loopback HTTP. It is also the portable CI job. The second runs those checks,
type checking, and Orca validate, test, check and inspect without installing
or enabling the plugin. Orca tests use a mock host. Check scenarios use no
credentials or external servers. A desktop visual check and live profile
acceptance remain separate manual release checks.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
