# OmniQuota for Orca

![OmniQuota for Orca · See what’s left as you work](docs/assets/cover.gif)

Check subscription limits in Orca’s right sidebar and status bar. Filter by provider, account or window, then hover over the status item to see when each value was measured. Your self-hosted [OmniQuota server](https://github.com/StixHub/omniquota) controls which details you can see.

[Local installation](#install-from-a-local-folder) · [Try the demo](#try-the-demo) · [Usage guide](docs/usage.md) · [Troubleshooting](#troubleshooting)

## Install from a local folder

Use **Orca Desktop 1.4.248 or later** with the Orca CLI on your path. Open a workspace. From the trusted plugin checkout containing [orca-plugin.json](orca-plugin.json), review the manifest and requested access.

```sh
orca plugin inspect .
orca plugin install .
```

Orca asks for approval before running code. Review the folder, version, capabilities and fingerprint, then run the exact approval command Orca prints if you trust this checkout. Repeat the review if the files change. Open **OmniQuota** in the right sidebar.

This is a trusted Node worker with your OS user’s access. It requests `secrets:own` for the saved connection and `notifications:show` for optional alerts. Orca loads the TypeScript sources directly. No npm install or separate build is needed for use.

## Try the demo

From the **OmniQuota server** folder, run `docker compose -f compose.demo.yaml up --build` or `go run ./examples/quickstart` with Go 1.27.5. Leave it running while you try the panel. The demo uses synthetic readings on loopback. You can try it without a provider account or a management console.

1. Enter **Server URL** `http://127.0.0.1:28417` and **Quota key** `demo-only-aggregate-key`. Choose **Connect**.
2. Look for **50% left** in the weekly Codex window. Open connection settings and reconnect with `demo-only-aliases-key` to see **Blue at 80%** and **Red at 20%**.
3. Open **Filters**, choose **Blue** under **Account**, then select **Used** above the filters. The same reading now shows **20% used**. Clear the filter to compare both accounts.
4. Choose **Forget** to remove the demo connection. Stop the server with **Ctrl+C**.

For a real connection, ask the operator for an HTTPS base URL and a dedicated quota key. A path prefix is fine. Leave off `/v1/quota` and keep credentials out of the URL. The worker stores the URL and key together in Orca Secrets. Never enter a management token or provider credential.

If your operator enables CLIProxyAPI client authentication, you can use your existing proxy client key for the shared aggregate view. Only do this on the OmniQuota server you trust with that key.

## Two ways to read the same limits

| Compact · remaining | Detailed · used |
| --- | --- |
| ![Compact sidebar showing 80% and 20% left](docs/assets/compact.png) | ![Detailed sidebar showing 20% and 80% used with reset times](docs/assets/detailed.png) |

Both screenshots show synthetic accounts in Orca Desktop. Switch between **Remaining** and **Used** without opening settings. **Details** adds measurement times and any account information shared by the server.

## Reading the sidebar

| Server or feature | What to expect |
| --- | --- |
| OmniQuota v1 | Bearer-authenticated `GET /v1/quota`. The plugin connects to one server at a time. |
| CPAMP v1.14.12 via OmniQuota | Codex snapshots. The plugin does not query CPAMP directly. |
| CLIProxyAPI via OmniQuota | Codex, Claude, Gemini and Antigravity where supported by the source and profile. |
| Aggregate profile | Mean, weighted mean, minimum or maximum per compatible window. Earliest reset may affect a single account. |
| Anonymous, aliases or detailed profile | Individual readings with server-issued labels. Optional details appear only when disclosed. |
| Status bar | Up to two matching values plus a count of additional rows. Hover for the breakdown. |

**0% left** is exhausted. **N/A** means no usable measurement, including a known reset that has passed. A **stale** percentage is an older individual reading. Refreshing the panel asks the server for its latest snapshot. The upstream measurement may still be old.

Filters narrow what you see. They cannot change server permissions. Treat labels, tooltips and any visible personal details as private when sharing your screen. See the [usage guide](docs/usage.md) for display preferences and alerts.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No sidebar entry | Open a desktop workspace, check that plugins are on and use `orca plugin list` to verify approval and status. |
| Cannot connect | Use the base URL on the worker’s machine. HTTP is allowed only on loopback. Check the certificate and use the final URL without redirects. |
| Access denied | Verify the profile assignment and reconnect with a valid key. A 401 or 403 stops polling and clears the connection. |
| A row is missing | Clear the filters, check the selected profile and ask the operator about source support and measurement age. |
| Values do not add up | Windows and accounts are separate. A percentage is a share of one limit, not a balance you can sum across rows. |

## Development

With Node 24 or later, run `npm test` for the portable synthetic tests used on Linux, macOS and Windows. With the Orca CLI available, `npm run verify` also generates local SDK declarations, type-checks the code and runs Orca’s validation, mock-host tests, panel check and inspection. Run these commands only on code you trust.

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
