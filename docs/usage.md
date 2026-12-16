# Using OmniQuota in Orca

## Install from a trusted checkout

Use Orca Desktop 1.4.300 or later on the machine that will run the worker.
Open a workspace. In **Settings → Plugins**, turn on plugins if needed.
In the folder containing `orca-plugin.json`, run these commands.

```sh
orca plugin inspect . --json
orca plugin install . --json
```

Check the source, version and requested access. The trusted Node worker runs
with your OS account’s privileges. It uses `secrets:own` for the encrypted
connection and `notifications:show` for optional desktop alerts. Granting
notification access leaves alerts off until you enable them in the panel.

If Orca returns `approval_required`, review the details and run the exact
command it prints with the matching fingerprint only if you trust this copy.
Orca loads TypeScript directly. A folder install appears as `local.omniquota`.
Open **OmniQuota** in the right sidebar or run the following command.

```sh
orca plugin open local.omniquota --panel omniquota --json
```

## Connect one profile

Enter the **Server URL** (for example, `https://quota.example.org/team`)
and a dedicated **Quota key** from your operator. A trusted operator can also
enable CLIProxyAPI client keys for a shared aggregate view. Leave off `/v1/quota`,
query parameters and credentials. Choose **Connect**. Use HTTPS except for a
loopback demo such as `http://127.0.0.1:28417`. The worker sends a Bearer key
only to the configured endpoint and refuses redirects. Provider credentials
and management tokens do not belong here.

Open the gear and select **Connection settings**. Editing the URL clears the key field.
The current connection stays active until you press **Connect** or **Forget**.
Connecting again replaces the previous record and resets preferences, even
at the same address. **Forget** stops polling and removes the encrypted record.
The worker never sends the saved key back to the panel.

## Choose a view

- Start in compact mode. The header shows the age of the oldest available measurement. **Details** adds local dates,
  observation times and any permitted plan or identity fields. **Compact**
  hides those details. Consider what is visible before sharing a screen.
- Open **Filters** to select a provider, account and window. Changing provider
  clears the other selections. A window combines scope and duration, so
  Codex Main and Spark stay separate even at the same duration. Model IDs
  and pool labels stay distinct. **Group by account** stacks each account’s
  windows together. **Group by window** compares accounts within each window.
  Providers always have separate cards. **Clear filters** restores all rows.
- Choose **Remaining** or **Used** above the filters. The status bar and
  progress bars follow this choice. Colors always reflect remaining capacity.
- Click a status item to open the sidebar. Hover for remaining and used quota,
  the reset and measurement time. Opening the panel from the bar requires
  a working desktop Orca CLI. You can also use the right sidebar directly.

### Customize the status bar

Choose **Left**, **Right** or **Hidden** under **Position**. The preview
uses your current filters and readings. To restore a hidden item, open
OmniQuota in the sidebar and change its position.

Choose **Minimal**, **Compact**, **Provider**, **Extended**, **Visual**,
**Countdown** or **Detailed**. Under **Customize indicator**, choose the
icon, provider, limit name, percentage and five-block meter. The reset
countdown uses the server reset time. Countdown falls back to a percentage
when that time is unknown. The meter is a text representation.

**Adaptive** highlights low and critical limits. **Always colored** adds
green for healthy readings. **Native** keeps the bar neutral. **Monochrome**
also makes panel percentage badges neutral. Alerts still use remaining quota.

**Automatic** prefers the lowest fresh remaining reading. Pin one limit
or show up to four in server order. **Combine percentages** puts several
percentages in one item. The sidebar retains every matching limit.
Search for **OmniQuota** in the command palette to open quotas or settings,
refresh, toggle used or remaining, or switch panel density.

Selections, display preferences and alert history share the encrypted
connection record across restarts. A change of profile mode resets them.
If a selected provider, account or window disappears, its filter clears and
alerts turn off. Filters only narrow the server’s current response.

## Interpret the numbers

**0% left** means exhausted. **N/A** means no usable reading. A zero duration
means the window length is unknown. A stale individual measurement stays
marked until its known reset. At reset, the value becomes unavailable until
the server provides a new measurement. A reset never implies a full balance.

Anonymous profiles use server labels. Aliases may include plans. Detailed
profiles may also disclose names and email addresses. Aggregate profiles
omit individual accounts. Each aggregate represents one provider, scope
and duration. The server chooses mean, weighted mean, minimum or maximum
remaining quota. In used mode, minimum remaining corresponds to maximum
used and vice versa. The earliest reset can affect just one contributor.
The aggregate timestamp is the oldest contributing observation.

## Set low-quota alerts

Under **Settings → Alerts**, adjust **Warning (%)** and **Critical (%)**.
Defaults are 20% and 10% remaining. The critical level changes the badge and
status color. Enable **Low-quota alerts** for a desktop notification when
a selected fresh window is at or below warning, including when you first
enable alerts. Several newly low windows share one notification. It contains
no account names, server address or percentages. Alerts work while the panel
is closed. The operating system may also require notification permission.

After Orca confirms delivery, a continuously low window stays quiet across
polls and restarts. If delivery fails, the next fresh reading retries the
alert while that window is still low and selected. A fresh
recovery above warning or a new reset cycle can trigger another alert.
Stale, unavailable and expired readings never trigger alerts. Turning alerts
off clears their history.

## Refresh and recover

The worker reads `GET /v1/quota` every minute while enabled. **Refresh**
requests the latest server snapshot. Its measurement time may stay the same.
Requests time out after ten seconds and do not overlap.

- **Access denied** means HTTP 401 or 403. The worker clears readings and
  credentials and stops polling. Obtain a valid quota key and reconnect.
- A server starting up may return HTTP 503. Other connection and response
  errors also clear readings and retry automatically. Check the final URL,
  certificate and server health if errors persist.
- If Orca cannot save secrets, check the OS key store before reconnecting.
  If removal fails, use **Forget** again when the key store is available.

If an entire window disappears, its confirmed alert stays in memory across
polls and restarts until the known reset. Without a reset time, the plugin
keeps the record for up to 24 hours after the window disappears. A fresh
reading above the warning threshold clears it sooner.
