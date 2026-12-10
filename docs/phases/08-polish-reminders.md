# Phase 08 — Pre-UAT polish and web reminders (`apps/web`, `apps/api`)

Status: done

## Goal

Before the owner's UAT: Today follows changes made on other devices, the remaining web design details exist (Switch account, "Added by you", the recovery key's saved date), and the web app can remind the owner to write the day's log with a push notification.

## In scope

1. Today adopts a newer synced version of the open day, and a save never overwrites a change it hasn't seen (decision A).
2. Email delivery to any address: documented as an owner item, no code (decision B).
3. "Switch" on Unlock: sign in to another account on this browser (decision C).
4. "Added by you" in the Add app dialog (decision D).
5. "Saved {date}" on the Settings Recovery Key row (decision E).
6. Daily reminders on the web through Web Push (decisions F to K): Settings Reminders group, a push subscription per browser, a reminder schedule on the API, a 15-minute cron that sends them, and the service worker that shows them.

## Out of scope

- Reminder notification actions (Write Now, Remind Me in 1 Hour, Skip Today): the iPhone design has them; the web notification only opens Today.
- The iPhone app and its local reminders (deferred).
- Buying and verifying a domain (owner).

## Open decisions (answer before the step that needs them)

All approved by the owner as recommended (2026-12-10); recorded in `docs/decisions.md` as decisions 75 (A) to 85 (K).

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| A | Today keeps the copy it opened with, and its autosave builds on the newest server version, so a change from another device can be overwritten without a merge. | The form adopts a newer synced version of its day whenever there is no unsaved typing. Saves build on the version the form last showed, so an edit that crosses another device's goes through the existing 409 merge (decisions 8 and 9) instead of overwriting it. | 08.2 |
| B | Codes and security emails reach only the Resend account's address while `EMAIL_FROM` is Resend's test sender. | No code: it needs the owner's domain verified in Resend, then `EMAIL_FROM` set to an address on it. Recorded in `docs/deploy.md`; UAT uses the Resend account's address until then. | 08.1 |
| C | "Switch" on Unlock signs in to another account, but this browser holds the current account's device and data. | Switch opens the email and passphrase form on Unlock. Nothing changes until another device of that account approves; then this browser's local data is wiped and replaced by the new account's (decision 63's wipe). The old account keeps this browser in its device list until it is removed from another device. Cancel returns to the normal Unlock. | 08.3 |
| D | "Added by you" in the design marks apps the user typed in, but every app in the list was typed in by the user (there is no starter list). | Mark the apps added while the dialog is open, so the user sees what they just created; no starter catalogue. | 08.3 |
| E | "Saved {date}" for the recovery key: nothing records when this browser's copy was made. | Store the time next to the local recovery key copy (setup, recovery, new key); show the row's date only on the browser that holds the copy. | 08.3 |
| F | Web reminders need a server to send them (decision 48). What does the server learn? | Per browser: its push endpoint, the reminder time, the days and the time zone. No entry content, ever. The push carries no payload at all: the service worker shows the fixed `notifications.reminderTitle` and `reminderBody` from `en.json`. Rows go when the device is removed, the account is deleted, the push service reports the endpoint gone, or the user turns reminders off. | 08.4 |
| G | Push needs VAPID keys. | A P-256 key pair made once: the private key as the Worker secret `VAPID_PRIVATE_KEY` (piped in, never shown), the public key as a plain Worker var served at `GET /v1/push/key`. The JWT `sub` is the web origin, not an email. | 08.4 |
| H | When does a reminder fire, and when not? | A cron every 15 minutes sends each reminder whose local time (in its time zone) falls in the last 15 minutes, on a chosen day, at most once per local day, and skips it when the account wrote an entry item since that local midnight. So it fires up to 15 minutes after the chosen time. The daily cleanup moves into the same cron, once a day at 03:00 UTC. | 08.5 |
| I | Days choice. | Mon to Fri by default (`settings.daysWeekdays`), or every day; stored as a 7-bit mask so a fuller picker can come later. Time in 15-minute steps, 17:00 by default. | 08.6 |
| J | iPhone Safari delivers Web Push only to an installed app (iOS 16.4 and later). | In a browser that can't subscribe (not installed on iPhone, or no Push API), the Reminders row explains why and points to Install, using a new `en.json` key; the existing `settings.remindersFooterWeb` (which says the web can't notify) is replaced by a new footer key. | 08.6 |
| K | SSRF: the API will POST to a URL the client gives. | Accept only `https` endpoints on the known push services (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`, `web.push.apple.com`); anything else is a 400. | 08.4 |

## Deliverables

- `apps/web`: Today adoption fix, Switch, Added by you, Saved date, Settings Reminders, service worker `push` and `notificationclick`
- `apps/api`: migration `0002_reminders.sql`, `GET /v1/push/key`, `PUT` and `DELETE /v1/reminders`, the 15-minute cron with VAPID signing
- `docs/strings/en.json`, `docs/decisions.md`, `docs/deploy.md`, `docs/acceptance.md`
- Tests for each step

## Acceptance criteria

- [x] Today open on one browser shows an entry changed on another after the next sync, when nothing is being typed; two browsers editing the same day end with a merged entry, not one overwriting the other.
- [x] Switch on Unlock signs in to another account after approval and leaves none of the first account's data in this browser.
- [x] Add app marks apps just added with "Added by you"; Settings shows "Saved {date}" on the browser that holds the recovery key copy.
- [x] Turning Daily Reminder on subscribes this browser and stores its schedule; off removes it; a browser that can't subscribe says why.
- [x] The cron sends a reminder only on a chosen day, within 15 minutes after the chosen local time, once per day, not after an entry was written that day, and drops endpoints the push service reports gone; tested with a fake clock and a fake push service.
- [x] The push request is signed with VAPID and carries no body; the API accepts only known push service endpoints.
- [x] Removing a device or deleting the account removes its reminder rows.

Standing rules:

- [x] No plaintext entry content, passphrase, key or recovery key in logs, caches, URLs, emails or pushes.
- [x] All UI text comes from `docs/strings/en.json` keys.
- [x] Types check and lint pass in every package.

Verified 2026-12-10: `e2e/today-sync.spec.ts`, `polish.spec.ts`, `reminders.spec.ts` (a stand-in push service; the full Chromium build, since the headless shell refuses notifications), `apps/api/test/reminders.test.ts` and `reminders-cron.test.ts` (fake clock and push service), `packages/core/test/push.test.ts`, plus `pnpm test`, `pnpm typecheck` and `pnpm lint`. A real notification on a phone is part of the owner's UAT.

## Steps

One commit each, code and its tests together, pushed after each:

- [x] 08.1 `docs: plan pre-uat polish and web reminders` (decisions A to K, `en.json` keys, decision B in `docs/deploy.md`)
- [x] 08.2 `fix(web): keep today in step with other devices`
- [x] 08.3 `feat(web): add switch account, added-by-you and the recovery key date`
- [x] 08.4 `feat(api): store reminder subscriptions and sign web pushes`
- [x] 08.5 `feat(api): send due reminders from a 15-minute cron`
- [x] 08.6 `feat(web): turn on daily reminders in settings` (sets `Status: done`)
