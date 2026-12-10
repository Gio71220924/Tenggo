# Deploying the milestone 3 preview

The API goes to a `workers.dev` address with its own D1 (`tenggo-preview`), and the web app to a Vercel project (decision 40). The custom domain and tagged-release deploys come in milestone 7.

Secrets are typed into `wrangler secret put` prompts only. Never paste one into chat, a commit or a `VITE_` variable.

## Once: API (Cloudflare)

Run from `apps/api`:

1. `pnpm exec wrangler login`
2. `pnpm exec wrangler d1 create tenggo-preview`, then put the printed `database_id` in `[[env.preview.d1_databases]]` in `wrangler.toml`.
3. `pnpm db:migrate:preview` (applies `migrations/` only; `test/dev-outbox.sql` is never applied remotely).
4. Each secret, with a fresh `openssl rand -hex 32` value for the three HMAC keys:
   - `pnpm exec wrangler secret put FAKE_SALT_SECRET --env preview`
   - `pnpm exec wrangler secret put EMAIL_CODE_SECRET --env preview`
   - `pnpm exec wrangler secret put ACCESS_TOKEN_SECRET --env preview`
   - `pnpm exec wrangler secret put RESEND_API_KEY --env preview` (sending access only). Resend's test sender delivers only to the Resend account's own address (decision 30).
5. `pnpm deploy:preview`, and note the `https://tenggo-api-preview.<account>.workers.dev` address.

## Once: web (Vercel)

1. Import the GitHub repo as a Vercel project with **Root Directory** `apps/web`. `apps/web/vercel.json` sets the build and the security headers.
2. Environment variables (Production and Preview):
   - `VITE_API_URL` = the workers.dev address from step 5. Not a secret: it ships in the bundle and the CSP's `connect-src`.
   - `ENABLE_EXPERIMENTAL_COREPACK` = `1`, so Vercel uses the `packageManager` pnpm version.
3. Deploy, and note the project's stable address (for example `https://tenggo-web.vercel.app`).
4. If that address differs from `WEB_ORIGIN` in `[env.preview.vars]`, change it in `wrangler.toml` and run `pnpm deploy:preview` again: CORS allows only that origin.

## Check

- Open the web address: Setup, the code email, write an entry, lock, unlock.
- The response headers include the CSP `frame-ancestors 'none'`, and `index.html` has the CSP meta with the workers.dev origin in `connect-src`.

## Later deploys

- API: `pnpm db:migrate:preview` when `migrations/` changed, then `pnpm deploy:preview` (from `apps/api`).
- Web: only through a tagged release (below).

## Backups and restore (decision 71)

- **Every day at 02:30 UTC** `.github/workflows/backup.yml` exports the remote D1, encrypts it with age to `docs/backup-public-key.txt`, and keeps it 30 days as the `d1-backup-<run>` artifact. It skips with a notice until `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exist (see the owner checklist). Run it by hand from the Actions tab with "Run workflow".
- **The private key** (the age identity) was made with `node scripts/backup.mjs keygen <file>` and saved outside the repo at `C:\Users\stevi\Documents\tenggo-backup-identity.txt`. Move it somewhere offline (a password manager or a USB key) and delete that file. Without it no backup can be opened; with it, every backup can. Never commit it or paste it anywhere.
- **A mistake in the last 7 days:** D1 Time Travel first (`wrangler d1 time-travel restore tenggo-preview --env preview --timestamp <time>`), no backup needed.
- **Restore a backup** (from `apps/api`): download the artifact, then `node scripts/backup.mjs restore <file.sql.age> <identity file>`. It builds a fresh local D1 in `.wrangler/restore` and prints the row count of every table. Check it, then load it remotely with `wrangler d1 execute tenggo-preview --remote --env preview --file <dump.sql>` into an empty database.
- **Restore tested on 2026-12-08:** the preview D1 (empty at the time: 0 rows in every table, matched after restore), and the local Playwright D1 as a copy with data: 11 accounts, 23 devices, 8 items, 22 security events, 15 login attempt rows, 0 email codes, all matched after encrypt, decrypt and import.

## Releases (decision 72)

`.github/workflows/release.yml` runs on a `v*` tag. It refuses a tag whose commit isn't on `main` and stops if a deploy secret is missing, then runs typecheck, lint and every test, applies the D1 migrations, deploys the Worker and deploys the web app with the Vercel CLI. To release, from an up-to-date `main`:

```sh
git tag v0.1.0
git push origin v0.1.0
```

Since 2026-12-10 the five deploy secrets exist and Vercel's Git auto-deploy is off (`git.deploymentEnabled: false` in `apps/web/vercel.json`): a push to `main` deploys nothing; a tag does.

**First release:** `v0.1.0` on 2026-12-10. Web: https://tenggo-diary.vercel.app (Vercel project `tenggo`; `VITE_API_URL` is a Config variable, not a Secret, so a CLI build can read it). API: https://tenggo-api-preview.tenggo-api.workers.dev, `WEB_ORIGIN` set to the web address.

**Email to any address (decision 76):** while `EMAIL_FROM` is `onboarding@resend.dev`, Resend delivers codes and security emails only to the Resend account's own address, so sign up with that address. To reach any address: add your domain in Resend, add its SPF and DKIM records in Cloudflare DNS, wait for "Verified", then set `EMAIL_FROM` in `[env.preview.vars]` (for example `Tenggo <security@your-domain>`) and release.

## Owner checklist (milestone 7)

Do these yourself; never paste a secret into chat or a commit.

1. **2FA** on GitHub, Cloudflare, Vercel and Resend.
2. **Backup key:** move `C:\Users\stevi\Documents\tenggo-backup-identity.txt` offline (password manager or USB key), then delete that file.
3. ✅ (2026-12-10) **GitHub secrets** (repo, Settings, Secrets and variables, Actions):
   - `CLOUDFLARE_API_TOKEN`: a Cloudflare API token limited to this account with **Workers Scripts: Edit** and **D1: Edit**.
   - `CLOUDFLARE_ACCOUNT_ID`: from the Cloudflare dashboard (not secret, kept with the token).
   - `VERCEL_TOKEN`: a Vercel access token scoped to the project's team.
   - `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`: from `vercel link` or the project's settings.
4. ✅ (2026-12-10) **Tell Claude when the Vercel secrets are in:** it then turns off Vercel's Git auto-deploy (`"git": { "deploymentEnabled": false }` in `apps/web/vercel.json`), so only tags deploy.
5. ✅ (2026-12-10, `v0.1.0`) **First release:** tag `v0.1.0` as above and check the Actions run.
6. **Later:** a custom domain for the web app and the API, and the Resend domain (SPF, DKIM), so emails reach any address, not only the Resend account's.
