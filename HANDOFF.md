# Handoff

Read README.md for structure and commands, then TASKS.md for what is next and DECISIONS.md for why things are as they are.

## State
- Branch: `claude/quirky-keller-96wpwh`. `main` still holds the original page.
- Vercel project `memorizesong` is linked to this repository. Production comes from `main`; other branches get previews behind a Vercel login.
- Production currently runs commit `d0f52f8`, deployed directly from the branch.

## Rules from the owner
Ask before production deployments, spending, destructive actions or contacting anyone. Merging this branch to `main` and going live is already approved for when the Neon database is connected.

## After the database is connected
1. Deploy, then check that `/api/health` says `"database":"ok"`. The build applies `lib/schema.sql`.
2. On the live site: sign up with a test address, add a song, sign in from a second browser, change the password, reset it with the recovery code, delete the account.

## Worth knowing
- `lib/schema.sql` runs on every deploy, so changes to it must be safe to repeat and must not break the version still running.
- Changing `normalize` or `lineKey` in `public/core.js` would orphan everyone's saved progress.
- A new file that the page needs must also be listed in `SHELL` in `public/sw.js`, or the app will not open offline.
- The tests empty the database they are given.
- When fixing a bug, check that the new test fails without the fix.
