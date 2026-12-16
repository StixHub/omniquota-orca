# Contributing to OmniQuota

Start with the [local demo](README.md) and reproduce the behavior with synthetic
accounts. For larger changes, open an issue to describe the intended user
experience first. Keep real credentials, selectors, private URLs and account
data out of commits, test fixtures and screenshots.

Use a short branch from main. Include a regression test for behavior changes
and update the relevant guide. Write commit titles and documentation in English.
In the pull request, explain what changed and which checks you ran.

## Local checks

Use Node 24 or later for `npm test`. With Orca Desktop and its CLI installed,
run `npm ci` and then `npm run verify` for type checks, worker tests and panel scenarios. Check
both light and dark themes for UI changes.
