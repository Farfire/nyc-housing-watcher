# NYC Housing Watcher

Project-only rules and facts go here. Global rules: ~/.agents/AGENTS.md.

## Startup reading, `HISTORY.md`, and `reports/`
- At the start of any task (small or big), read `AGENTS.md`, `PROJECT.md` (if present), and `HISTORY.md` (if present) first.
- **Logging:** follow the `history-md` skill. Same task or a follow-up: update its row and its report. New task: add a row at the bottom of the `HISTORY.md` table (`YYYY-MM-DD HH:MM`, at most 5 lines, link to the report in `reports/`). Never delete or shorten another agent's row. This repository is public: never commit secrets or the watched group names.

## Privacy (public repository)
- This repository is **public**. Never commit API keys, notification tokens, WhatsApp group names, WhatsApp JIDs, phone numbers, or WhatsApp auth state (`data/`).
- All secrets and watched group mappings live only in git-ignored `.env` locally and `fly secrets` in production.

## Architecture
- Always-on Node 22 ESM service (`src/index.mjs`) using Baileys (read-only linked WhatsApp device), built-in `node:sqlite`, Gemini Flash-Lite REST API, and iPhone notifications through the `phone-notifications` project.
- Run tests with `npm test` (unit + **customer-flow** scenarios in `test/customer-flow.test.mjs`: multi-message bursts, fake image bytes, read vs unread outcomes).

## Done means (this repo)
- Every time you finish a change, commit, push to `main` and run `fly deploy` without asking. Check for private values first: this repository is public.
- Follow global `done-check`: before deploy, `npm test` must pass and customer-flow tests must cover at least one album-style burst (text + several images), skipped-only batch (all marked read), and a retained match (only that message stays unread).
