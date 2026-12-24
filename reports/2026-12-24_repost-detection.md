# Repost detection for apartment alerts

**Goal:** flag apartments that keep being reposted (possible red flag) and say when one is new.

**Root cause of the gap:** the old check only compared wording with the last 200 alerted posts, so it missed reworded ads and copies the filter had skipped.

**Now:** each match is compared with every earlier stored post in SQLite.
- Same listing: same price, bedrooms and area, or near-identical text without conflicting size or area.
- Reposts start with `🔁 Repost:` and show the number of postings, the first date and any old price.
- New apartments end with `🆕 First time seen`.
- Copies sent within 12 hours count as one posting. Photo-only posts are never matched on their placeholder text.
- Skipped posts have no extracted facts, so they count only when wording and numbers match.

**Checks:** 21 automated tests, plus a replay on the stored production posts.

**Known limits:** history starts when the watcher first stored messages. Two different apartments with the same price, size and area look like a repost.
