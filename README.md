# Nines

Sudoku with friends: play alone, share one board in **Co-op**, or race the same puzzle in **Versus**.
Built with Next.js on Vercel (free Hobby plan) and Supabase (free plan) for sign-in, the database, refereeing and live updates.

Solo play works with no setup at all, even offline. Friends and matches need the Supabase steps below.

## Run it on your computer

You need [Node.js 22](https://nodejs.org) and [Git](https://git-scm.com).

```bash
git clone https://github.com/HamzaConcepts/nines-sudoku.git
cd nines-sudoku
npm install
npm run dev
```

Open http://localhost:3000. Solo play works straight away.

To turn on accounts and multiplayer, copy `.env.example` to `.env.local` and fill in the two Supabase values (see step 1 below), then restart `npm run dev`.

## One-time setup (all free)

### 1. Supabase project
1. At [supabase.com](https://supabase.com), create a **free** project in the region closest to most of your friends (every move makes a round trip there).
2. In **Project Settings → API**, copy the **Project URL** and the **anon / publishable key** into `.env.local` as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Never put the service role key in the app.
3. Apply the database: install the [Supabase CLI](https://supabase.com/docs/guides/cli), then
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
   This creates every table, security rule and referee function, loads 1,700 graded puzzles, and schedules the cleanup jobs.
   (Without the CLI you can paste each file in `supabase/migrations/` into the SQL editor, in name order.)

### 2. Google sign-in
1. In [Google Cloud Console](https://console.cloud.google.com), create a project, then **APIs & Services → OAuth consent screen**: External, app name "Nines", scopes `openid`, `email`, `profile` only. Leave it in **Testing** and add your friends' Google emails as test users (up to 100). That keeps the app friends-only.
2. **Credentials → Create credentials → OAuth client ID → Web application.**
   - Authorized JavaScript origins: `http://localhost:3000` and your Vercel address.
   - Authorized redirect URI: `https://<your-project-ref>.supabase.co/auth/v1/callback`
3. In Supabase, **Authentication → Sign In / Providers → Google**: turn it on and paste the client ID and secret.
4. In Supabase, **Authentication → URL Configuration**: Site URL = your Vercel address; add redirect URLs `http://localhost:3000/**` and `https://<your-app>.vercel.app/**`.

### 3. Vercel
1. At [vercel.com](https://vercel.com) (Hobby plan), **Add New → Project** and import this GitHub repository.
2. Add environment variables `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `CRON_SECRET` (any long random string).
3. Deploy. Every push to `main` deploys again, and every pull request gets a preview link.
4. A daily Vercel Cron job calls `/api/keep-alive`, so the free Supabase project never pauses for inactivity.

### 4. Notifications when the app is closed (optional)
Friend and match requests also arrive as phone or desktop notifications when Nines is closed. The database calls a small Edge Function, `supabase/functions/push`, through `pg_net`.
1. Deploy it with verification off (it checks its own shared secret): `npx supabase functions deploy push --no-verify-jwt`.
2. If your project ref isn't `vgxtdoovbrfqfsonrvwy`, update the `push_url` row in `private.app_config` to `https://<your-project-ref>.supabase.co/functions/v1/push`.
3. Open the function's URL once in a browser. It makes its VAPID key pair and stores it in the database, so there are no keys to copy.
Players turn it on in **Settings → Notifications**. On iPhone it works only after adding Nines to the Home Screen.

Then send your friends the Vercel link. They sign in with Google, pick a username, and add each other.

## How it is built

| Part | Where |
| --- | --- |
| Sudoku engine (solver, human-technique grader, generator, transforms) | `src/engine/` (plain TypeScript, no React) |
| Board model, settings, keyboard | `src/game/` |
| Screens | `src/app/` (Next.js App Router) |
| Design tokens (colours, type, spacing, dark mode) | `src/styles/tokens.css` |
| Database, security rules, referee functions | `supabase/migrations/` |
| Offline puzzle pack for solo | `src/data/puzzles.json` |

The server owns every match: the solution lives in a private schema, `submit_move` judges each move with the server clock, and row-level security means a versus opponent's digits can never be read, even through the API.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Local app at http://localhost:3000 |
| `npm test` | Engine unit tests (Vitest) |
| `npm run lint` | Type check |
| `npm run e2e` | Browser tests: solo games and an accessibility check (axe) on phone and desktop sizes |
| `npm run build` | Production build |
| `npx tsx scripts/pack.ts 60 400` | Regenerate the offline pack and the puzzle library migration |
| `npx tsx scripts/pack.ts 60 100 snack out.sql` | Regenerate only some levels (here Snack Size) into a new migration |
| `scripts/test-db.sh` | Run the database tests on a throwaway local Postgres (Linux/macOS) |
