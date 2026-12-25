# Known issues

- **Exposed key:** the old RapidAPI key is in the public git history. Removing it from the code does not make it safe; it must be cancelled.
- **Accounts are off in production** because there is no database. They are tested only against local and CI Postgres.
- **Real translations are not verified.** The development environment blocks MyMemory, so tests use a stand-in.
- **Genius search is not verified** against the real service, only with stand-ins. It is off unless `RAPIDAPI_KEY` is set.
- **No password reset or email verification.** A forgotten password means a lost account; a backup file still helps.
- **No rate limits without a database.** Search and lyrics are open to heavy use until one is connected.
- **Preview and production would share a database** if the same one is connected to both.
- **Lyrics rights:** lyrics are usually copyrighted and LRCLIB is community-run. Get advice before promoting or charging for the app.
- **Old browsers:** word splitting needs `Intl.Segmenter` (Firefox 125 or later; current Chrome, Edge and Safari).
