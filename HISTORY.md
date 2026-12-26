# History

| Date | Recap | Report |
|---|---|---|
| 2026-12-24 17:00 | Apartment alerts now compare price, size, area and wording with every earlier post. Reposts start with "Repost:" and show since when; new ones say "First time seen". | [report](reports/2026-12-24_repost-detection.md) |
| 2026-12-24 20:41 | Ads without dates were accepted or rejected at random. The filter now accepts them unless stated dates are incompatible: 17 of 18 checks accepted, up from 3 of 18. | [report](reports/2026-12-24_consistent-housing-filter.md) |
| 2026-12-25 21:51 | Alerts now arrive as short iPhone notifications with the project logo instead of Slack: price, size, area, date, repost history, group. The full post stays unread in WhatsApp. 21 of 21 tests pass. | [README](README.md) |
| 2026-12-25 22:11 | Tapping an alert opens WhatsApp. 21 of 21 tests pass. | [README](README.md) |
| 2026-12-25 22:21 | Only full apartments for two now: 1 or 2 bedrooms, no studios, rooms or roommates. Unclear ads are still sent and say what is unclear. Alerts name the person and the groups. Live check: 14 of 14 test ads right in 3 of 3 rounds; 22 of 22 tests pass. | [README](README.md) |
| 2026-12-25 22:38 | Simpler alerts: they start with "New" or "Repost", sizes read "2 beds, 1 bath", and missing dates read "No dates". 22 of 22 tests pass. | [README](README.md) |
| 2026-12-25 23:56 | New logo: a modern skyscraper with aligned windows. | [README](README.md) |
| 2026-12-26 00:53 | Alerts now read like a text message: "1 bed in Astoria, $3,000", then the date and a few words. Reposts start with "Again". 22 of 22 tests pass. | [README](README.md) |
| 2026-12-26 10:34 | Alert fields in the database and code renamed (`alert_ts`, `alerts_sent`, `alert_failed`), and the unused old chat-alert keys removed from the server. Live counts identical before and after (465 messages, 6 sent). The one-time migration is in commit 5372c7d. 22 of 22 tests pass. | [README](README.md) |
