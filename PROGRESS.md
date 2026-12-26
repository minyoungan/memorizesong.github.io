# Progress

## 2026-12-25, first session
- Audited the original page: no backend, progress lost on refresh, API key in public code.
- Rebuilt it with an API, Postgres schema, accounts, sync, song library, pasted lyrics and 12 languages.
- Deployed the guest version to https://memorizesong.vercel.app and checked search, lyrics, quiz and saved progress there.
- Added `memorizesong.pianoten.com` to the Vercel project. DNS is not set.

## 2026-12-25, second session (started 16:11 UTC)
- Fixed: edits from a device with a slow clock could lose to older server data.
- Fixed: very long titles or artist names from search would have blocked sync.
- Fixed: a full browser storage would have thrown an error instead of making room or warning.
- Quiz now grows from one word, to half a line, to the whole line. Added hints, the previous line as a cue, and typo tolerance.
- Added review across all songs, editing of pasted lyrics, backup and restore, and password change.
- Made sign-up prominent, at the owner's request.
- Added browser tests and GitHub Actions. Two new tests at first passed even with their bug put back; both were corrected and now fail without the fix.
- Checked accessibility with axe on four screens (no violations), sync speed, and behaviour with the database down.
- Checked real translations on the live site: English to Korean lines appeared, with no errors. Also saw the service's real daily-limit reply, which matches what the app checks for.
- Added a recovery code for forgotten passwords and a "Show password" option. The owner chose Neon and approved going live once it is connected.

## 2026-12-26
- Database still not connected, so not launched.
- Added practice when nothing is due, hiding the words in Study, offline use and phone install, refresh when returning to the tab, and dark mode.
- Checked the main screens with axe in light and dark mode: no violations.
