# Tasks

## Needs the owner
1. **Cancel the RapidAPI key** that was published in this public repository. It is still in `main` and in the git history.
2. **Add a Neon Postgres database** in Vercel (`memorizesong` project > Storage), for both Production and Preview. Sign-up stays hidden until this exists.
3. **Approve a production deployment** of the current branch.
4. **Merge `claude/quirky-keller-96wpwh` into `main`**, then turn off GitHub Pages. Until then, a push to `main` would put the old page on the live site.
5. **Add the DNS record** for `memorizesong.pianoten.com`: `CNAME`, host `memorizesong`, value `c8076b313599a9ee.vercel-dns-017.com`.

## Next, once unblocked
1. Test sign-up, sync and deletion on the live site (after 2 and 3).
2. Password reset by email. Needs an email service and a sender domain.

## Ideas, not committed to
- Email verification.
- Offline app install. Opened songs can already be reviewed if the page is loaded, but the page itself needs a connection.

## Done
See PROGRESS.md.
