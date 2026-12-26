# Decisions

| Decision | Why |
|---|---|
| Plain HTML, CSS and JS with no build step | Matches the original; the app is small enough not to need a framework. |
| Works without an account, syncs with one | People can start at once, and an outage does not stop studying. |
| Last write wins, per song and per line | Simple, and conflicts are rare for one person's data. Edits are always stamped later than the version they replace. |
| Progress is keyed by a hash of the line's text | Repeated choruses share one card, and progress survives edits elsewhere in the song. |
| LRCLIB for lyrics, Genius optional | LRCLIB needs no key. Genius is used first if `RAPIDAPI_KEY` is set. |
| Translations are requested by the browser | The free limit is per IP address, so each visitor gets their own. |
| Searched lyrics are cached only in the browser | The server stores only lyrics a user pasted. |
| Neon rather than the installed Supabase integration | The account's existing free Supabase database is suspended; an app used now and then needs one that wakes by itself. |
| Recovery code instead of reset emails | Works with no email service. Only a hash is stored, each code works once, and using it signs out other devices. |
| A miss drops two levels, a hint one | Going back to zero for one slip on a long line would be discouraging. |
| One typo forgiven per 8 characters | Whole-line answers would otherwise fail on trivial slips. Short words must be exact. |
| Node pinned to 22 | It is the version the tests run on. |
| Practice does not change the schedule | Repeating lines early would otherwise push their real reviews too far away. |
| Service worker always tries the network first | Offline use must never leave people on an old version. |
| Go live only once Neon is connected | Chosen by the owner on 2026-12-25, along with merging to `main`. |
