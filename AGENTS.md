# NYC Housing Watcher

Project-only rules and facts go here. Global rules: ~/.agents/AGENTS.md.

## Privacy (public repository)
- This repository is **public**. Never commit API keys, Slack tokens, Slack channel IDs, WhatsApp group names, WhatsApp JIDs, phone numbers, or WhatsApp auth state (`data/`).
- All secrets and watched group mappings live only in git-ignored `.env` locally and `fly secrets` in production.

## Architecture
- Always-on Node 22 ESM service (`src/index.mjs`) using Baileys (read-only linked WhatsApp device), built-in `node:sqlite`, Gemini Flash-Lite REST API, and Slack Web API.
- Run tests with `npm test`.
