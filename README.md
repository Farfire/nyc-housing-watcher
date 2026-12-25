<img src="logo.png" width="80" alt="NYC Housing Watcher logo">

# NYC Housing Watcher

Always-on, low-token WhatsApp group watcher that filters NYC long-term apartment listings (text-only) using **Gemini Flash-Lite** and sends each match as an iPhone notification through [phone-notifications](https://github.com/Farfire/phone-notifications).

## How it works

1. Connects to WhatsApp as a **read-only linked device** (`@whiskeysockets/baileys`) and listens only to the group JIDs configured in `WATCH_GROUPS_JSON`, plus every joined group inside the communities in `WATCH_COMMUNITIES`.
2. Persists incoming text messages (and media captions, never downloading image bytes) to a local **SQLite** database (`node:sqlite`) with per-group watermarks.
3. Every 5 minutes (and immediately on startup to catch up after any outage):
   - Uses **0 LLM tokens** when no new messages exist.
   - Batches pending text messages to **Gemini Flash-Lite** for structured JSON filtering (full apartment, 6+ months starting spring 2027, NYC area; matches even when rent, dates or lease length are omitted), plus useful deals (🏷️) and NYC events (🎉).
   - Compares each match with every earlier stored post (price, size and area, or near-identical text). Reposts start with "🔁" and show how often and since when; new apartments say "🆕 First time seen". Copies sent to several groups within 12 hours are not reposts.
   - Sends each match as one short notification (price, size, area, date, repost history, person, group, what is unclear, summary) and marks it notified only once it was accepted. The full post stays unread in WhatsApp. Failed notifications retry automatically on the next cycle without re-calling Gemini.

## Local setup

```bash
cp .env.example .env
# Fill GEMINI_API_KEY, NOTIFY_URL, NOTIFY_TOKEN, and WATCH_GROUPS_JSON
npm install
npm test
npm start
```

## Deploy to Fly.io (24/7)

```bash
fly launch --no-deploy
fly volumes create wa_data --size 1 --region ewr
fly secrets set GEMINI_API_KEY=... NOTIFY_URL=... NOTIFY_TOKEN=... WATCH_GROUPS_JSON='{"<jid>":"<label>"}'
fly deploy
fly logs   # Scan the one-time QR code in WhatsApp -> Linked Devices
```

All credentials and watched group names/JIDs stay in `.env` (git-ignored) or Fly secrets and are never committed to Git.
