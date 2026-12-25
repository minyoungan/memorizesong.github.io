# Tasks

## Needs the owner
1. **Cancel the RapidAPI key** that was published in this public repository. It is still in `main` and in the git history.
2. **Add a Neon Postgres database** in Vercel (`memorizesong` project > Storage), for both Production and Preview. Sign-up stays hidden until this exists.
3. **Add the DNS record** for `memorizesong.pianoten.com`: `CNAME`, host `memorizesong`, value `c8076b313599a9ee.vercel-dns-017.com`.

## Next, once the database is connected
The owner has approved going live at that point.
1. Merge `claude/quirky-keller-96wpwh` into `main`, which deploys it, then test accounts live as HANDOFF.md describes. Until the merge, a push to `main` would put the old page on the live site.
2. Optional: password reset by email, for people who lose their recovery code. Needs an email service and a sender domain.

## Ideas, not committed to
- Email verification.
- Offline app install. Opened songs can already be reviewed if the page is loaded, but the page itself needs a connection.

## Done
See PROGRESS.md.
