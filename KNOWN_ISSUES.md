# Known issues

- **Exposed key:** the old RapidAPI key is in the public git history. Removing it from the code does not make it safe; it must be cancelled.
- **Accounts are off in production** because there is no database. They are tested only against local and CI Postgres.
- **Translations have a daily limit.** MyMemory's free allowance is per IP address, so people on a shared network can run out together. The app says so and the rest still works. Quality is that of machine translation.
- **Genius search is not verified** against the real service, only with stand-ins. It is off unless `RAPIDAPI_KEY` is set.
- **No email.** Password reset uses the recovery code shown at sign-up. Someone who loses both the password and the code loses the account. Addresses are not verified.
- **No rate limits without a database.** Search and lyrics are open to heavy use until one is connected.
- **Preview and production would share a database** if the same one is connected to both.
- **Lyrics rights:** lyrics are usually copyrighted and LRCLIB is community-run. Get advice before promoting or charging for the app.
- **Old browsers:** word splitting needs `Intl.Segmenter` (Firefox 125 or later; current Chrome, Edge and Safari).
