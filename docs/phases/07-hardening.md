# Phase 07 — Hardening and release, web (`apps/api`, CI)

Status: done

## Goal

The API sends security emails, cleans up after itself, and has backups that have been restored once; releases go out only from tagged commits on `main`, once the owner adds the deploy secrets.

## In scope

- Security emails through `sendEmail` (Resend) for: new device request, device approved, recovery key used, passphrase changed, account deleted. Subject and body from `en.json`; never entry content, keys, codes or the passphrase.
- A daily Worker cron that purges what has outlived its purpose (decision B).
- D1 backups: a scheduled GitHub Actions workflow and a restore script, plus one restore done and recorded (decision C).
- A release workflow: on a `v*` tag of a commit on `main`, run every check, apply D1 migrations, deploy the Worker and the web app (decision D).
- `docs/deploy.md`: backups, restore, release, and the owner's checklist (secrets, 2FA, custom domain).
- `docs/acceptance.md` milestone 7 reworded for the web (decision A).

## Out of scope

- The iPhone items (app icon, App Store privacy answers, TestFlight, Expo and Apple 2FA): deferred with the native app.
- Creating accounts, secrets, the custom domain and turning on 2FA: owner tasks, listed in `docs/deploy.md`. The workflows are written now and run once the secrets exist (the owner: "API key nanti aja, yang penting jadi dulu").

## Open decisions (answer before the step that needs them)

All approved by the owner as recommended (2026-12-08); recorded in `docs/decisions.md` as decisions 69 (A), 70 (B), 71 (C), 72 (D), 73 (E) and 74 (F).

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| A | Milestone 7 mixes web and iPhone release items. | Reword for the web: security emails, cleanup, backups with one tested restore, tagged deploys, 2FA on GitHub, Cloudflare, Vercel and Resend. The iPhone items move to "Deferred". | 07.1 |
| B | Nothing removes data whose purpose has ended (decision 63 left the 30-day purge to this milestone). | Daily cron (03:00 UTC): delete accounts deleted more than 30 days ago with their device rows; item tombstones older than 30 days; expired email codes; finished login attempt rows; pending and denied device rows past their expiry. Nothing else. | 07.3 |
| C | Backups. D1's built-in Time Travel restores to any minute of the last 7 days (free plan) but isn't a copy we hold. The repo is public, so a plain export can't be a CI artifact. | Daily workflow: `wrangler d1 export` of the remote D1, encrypted with `age` to a public key whose private key the owner keeps offline (only the public key is in the repo), kept as a 30-day artifact. Restore script: decrypt, import into a fresh local D1, check row counts. The tested restore uses today's preview D1. Time Travel stays the first tool for a recent mistake. | 07.4 |
| D | Today Vercel deploys every push to `main`, and the Worker is deployed by hand. | `release.yml` on tags `v*`: refuse a tag whose commit isn't on `main`, run typecheck, lint and tests, apply migrations, `wrangler deploy`, then `vercel deploy --prod` with the CLI. Vercel's Git auto-deploy is turned off in `vercel.json` in the same step as the owner adds `VERCEL_TOKEN`, so the preview keeps updating until then. | 07.5 |
| E | Email bodies don't exist yet, only subjects. | New `en.json` keys, plain text, no entry content: `newDeviceBody` ("Someone signed in to Tenggo with your email and passphrase on {device} and is waiting for approval. Nothing opens until one of your devices approves it. If this wasn't you, deny it and change your passphrase."), `deviceApprovedBody` ("{device} can now open your diary. If this wasn't you, remove it in Settings and change your passphrase."), `recoveryUsedBody`, `passphraseChangedBody`, `accountDeletedBody` along the same lines. | 07.2 |
| F | Should an email failure fail the action? | No: the action is already committed. Send after the database batch with `waitUntil`; a failure is logged by name only. Verification codes keep failing loudly, as now. | 07.2 |

## Deliverables

- `apps/api`: security emails, `scheduled` handler and cron trigger, tests
- `.github/workflows/backup.yml`, `.github/workflows/release.yml`, `apps/api/scripts/restore.mjs`, `docs/backup-public-key.txt`
- `docs/deploy.md`, `docs/strings/en.json`, `docs/decisions.md`, `docs/acceptance.md`

## Acceptance criteria

- [x] Each of the five events sends one email to the account's address (test outbox in tests), with the `en.json` subject and body; a test checks none contains entry text, a key, a code or the passphrase.
- [x] The cron removes exactly the rows in decision B and keeps everything younger; tested with the Worker's `scheduled` handler.
- [x] The backup workflow produces an encrypted export; the restore script turns one back into a local D1 with matching row counts, done once against the preview D1 and recorded in `docs/deploy.md`.
- [x] `release.yml` deploys only from a `v*` tag on `main`, after typecheck, lint and tests pass (checked by reading the workflow and a dry run of the guard).
- [ ] Owner: 2FA on GitHub, Cloudflare, Vercel and Resend; deploy secrets added; first tagged release (tracked in `docs/deploy.md`, not blocking `Status: done` of the code).

Standing rules:

- [x] No plaintext entry content, passphrase, key or recovery key in logs, caches, URLs or emails.
- [x] Secrets only in Worker secrets, `.dev.vars` and GitHub secrets.
- [x] Types check and lint pass in every package.

Verified 2026-12-08: `test/e2e.test.ts` (the five emails, no secret in them, a failing sender doesn't fail the action), `test/purge.test.ts`, the restore recorded in `docs/deploy.md`, the release guard's dry run (a commit on `main` passes, one off it is refused), plus `pnpm test`, `pnpm typecheck` and `pnpm lint`. The owner items stay open in `docs/deploy.md`.

## Steps

One commit each, code and its tests together, pushed after each:

- [x] 07.1 `docs: plan milestone 7 for the web` (decisions A to F, `en.json` keys)
- [x] 07.2 `feat(api): send security emails`
- [x] 07.3 `feat(api): purge expired data daily`
- [x] 07.4 `ci: back up d1 daily, encrypted, with a restore script`
- [x] 07.5 `ci: deploy only from tagged commits on main` (sets `Status: done`)
