# Lyric Memorizer

Search for a song (or paste lyrics), read it line by line with translations, and learn it by heart with spaced-repetition quizzes. It works without an account; signing in syncs songs and progress between devices.

## How it fits together

- `public/`: the site, plain HTML, CSS and JavaScript with no build step. `core.js` is the study logic, `store.js` is local storage and sync.
- `api/`: Vercel Functions: `search`, `lyrics`, `auth`, `sync`, `health`.
- `lib/`: shared server code and `schema.sql`.

Lyrics come from [LRCLIB](https://lrclib.net), which needs no key, or from Genius via RapidAPI first when `RAPIDAPI_KEY` is set. Translations come from MyMemory, called from the browser.

## Run locally

Needs Node 22+ and, for accounts, Postgres.

```sh
npm install
cp .env.example .env   # edit it
npm run migrate
npm run dev            # http://localhost:3000
```

Tests: `TEST_DATABASE_URL=postgres://... npm test`. Use a throwaway database, because the tests empty it. Without the variable, the API tests are skipped.

## Deploy to Vercel

1. Import this repository in Vercel. `vercel.json` holds the settings.
2. Under Storage, add a Neon Postgres database and connect it to the project. This sets `DATABASE_URL`.
3. Optionally add `RAPIDAPI_KEY` under Environment Variables.
4. Redeploy. Each deploy applies `schema.sql`, which is safe to repeat.
5. Check `/api/health`: `database` should be `ok`.
6. Add your domain under Settings > Domains and create the DNS records Vercel shows.

## Known limits

There is no password reset, since that needs an email service.
