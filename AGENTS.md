# NYC Housing Watcher

Project-only rules and facts go here. Global rules: ~/.agents/AGENTS.md.

## Startup reading, `HISTORY.md`, and `reports/`
- At the start of any task (small or big), read `AGENTS.md`, `PROJECT.md` (if present), and `HISTORY.md` (if present) first.
- After any substantive task, write a concise report to `reports/YYYY-MM-DD_<short-slug>.md` (update the existing report on same-task follow-ups; create a new file for a different task), append one timestamped row (`YYYY-MM-DD HH:MM` | ≤5-line recap | link to report) to the append-only table in `HISTORY.md`, and commit and push to GitHub (never commit secrets or watched group mappings — this repo is public).

## Privacy (public repository)
- This repository is **public**. Never commit API keys, Slack tokens, Slack channel IDs, WhatsApp group names, WhatsApp JIDs, phone numbers, or WhatsApp auth state (`data/`).
- All secrets and watched group mappings live only in git-ignored `.env` locally and `fly secrets` in production.

## Architecture
- Always-on Node 22 ESM service (`src/index.mjs`) using Baileys (read-only linked WhatsApp device), built-in `node:sqlite`, Gemini Flash-Lite REST API, and Slack Web API.
- Run tests with `npm test` (unit + **customer-flow** scenarios in `test/customer-flow.test.mjs`: multi-message bursts, fake image bytes, read vs unread outcomes).

## Done means (this repo)
- Every time you finish a change, commit, push to `main` and run `fly deploy` without asking. Check for private values first: this repository is public.
- Follow global `done-check`: before deploy, `npm test` must pass and customer-flow tests must cover at least one album-style burst (text + several images), skipped-only batch (all marked read), and a retained match (only that message stays unread).
