# Accounts and secrets

Claude Code can write every config file and run everything locally, but it can't create accounts, pay, or prove who you are. Do these yourself, then give Claude Code only the values marked as config (never paste a secret into chat or a commit).

## Accounts to create

| Account | Needed for | Cost | Needed by milestone |
| --- | --- | --- | --- |
| GitHub | The repo, CI | Free | 1 |
| Cloudflare | Workers (API), D1 (database), DNS for the domain | Free plan is enough at launch | 2 |
| Domain (for example `tenggo.app`, check availability) | Web app address, email sender domain | Yearly, depends on the extension | 2 |
| Resend | Verification codes and security emails | Free plan: 3,000 emails a month, 100 a day | 2 |
| Vercel | Hosting the web app | Free to start | 3 |
| Expo (EAS) | Cloud iOS builds without a Mac, TestFlight uploads, push | Free plan includes a limited number of builds a month (about 15 iOS) | 4 |
| Apple Developer Program | Installing beyond 7-day builds, push notifications, TestFlight, App Store | 99 USD a year | 4 |

Notes:

- **Apple:** you need an Apple Account with two-factor authentication. Enrolling as an individual lists your legal name as the seller on the App Store.
- **Resend:** add the domain, then add the DNS records Resend shows (SPF and DKIM) in Cloudflare DNS. Codes won't reach inboxes reliably until the domain is verified.
- **Turn on two-factor authentication** on GitHub, Cloudflare, Vercel, Expo, Resend and Apple before milestone 7. The architecture spec relies on it.

## Secrets

Generate random secrets with `openssl rand -hex 32`. Set Worker secrets with `wrangler secret put <NAME>`. For local development put them in `apps/api/.dev.vars`, which must be in `.gitignore`.

| Name | Where it lives | What it is |
| --- | --- | --- |
| `RESEND_API_KEY` | Worker secret | From the Resend dashboard, sending access only |
| `FAKE_SALT_SECRET` | Worker secret | 32 random bytes. Makes fake salts for unknown emails at prelogin. Never rotate without a plan: it changes every fake salt |
| `EMAIL_CODE_SECRET` | Worker secret | 32 random bytes. HMAC key for stored email codes and rate-limit keys |
| `ACCESS_TOKEN_SECRET` | Worker secret | 32 random bytes. Signs the 15-minute access tokens (HMAC) |
| `EXPO_ACCESS_TOKEN` | Worker secret | Only if "enhanced push security" is turned on in Expo; lets the Worker send push |
| APNs key | Stored by EAS | Created by `eas credentials` during the first iOS build. Not in the repo |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions secrets | Lets CI deploy the Worker and run D1 migrations |
| `EXPO_TOKEN` | GitHub Actions secret | Lets CI run EAS builds |
| `VERCEL_TOKEN` | GitHub Actions secret | Only if CI deploys the web app instead of Vercel's Git integration |

## Config values (not secret, fine in the repo)

| Value | Where |
| --- | --- |
| D1 database id and name | `apps/api/wrangler.toml` |
| API base URL | `apps/web` and `apps/ios` env config (`VITE_API_URL`, `EXPO_PUBLIC_API_URL`) |
| Email sender address (for example `security@tenggo.app`) | `apps/api/wrangler.toml` vars |
| iOS bundle id (for example `app.tenggo.ios`) | `apps/ios/app.json` |
| Expo project id | `apps/ios/app.json`, after `eas init` |

## Never

- Never commit `.dev.vars`, `.env`, `credentials.json` or EAS credential files.
- Never put a secret in a `VITE_` or `EXPO_PUBLIC_` variable: those are shipped to every user.
- Never log a request body on the API: it can hold `authKey`, codes or ciphertext.
