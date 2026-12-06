# Phase 04 — PWA and desktop install (`apps/web`)

Status: in-progress

## Goal

The web app installs as an app on the iPhone home screen and on the laptop (Chrome or Edge), opens offline after the first visit, and is comfortable on a phone screen, with the same encryption rules as the browser version.

## In scope

- Web app manifest, icons from `docs/assets/web/`, and the iOS home screen tags (apple-touch-icon, standalone display, status bar, theme color for both themes).
- A phone layout for the milestone 3 screens: below a phone-width breakpoint the sidebar becomes a bottom tab bar and columns stack; safe areas (notch, home indicator), no input zoom, no horizontal scroll.
- A service worker that caches only the app shell (the built `index.html` and hashed files under `/assets`), so the installed app opens offline. It never caches API responses or anything decrypted.
- Asking the browser to keep local storage (`navigator.storage.persist()`), so installed data is not evicted.
- An install hint in Settings (decision C).
- Desktop: the same PWA installed from Chrome or Edge. No separate desktop build.

## Out of scope

- iPhone native app (Expo), kept in `deferred-ios.md` until the owner joins the Apple Developer Program.
- Reminders through Web Push (decision B).
- Everything in milestones 5 to 7 (device approval, recovery, security emails, release).

## Open decisions (answer before the step that needs them)

All approved by the owner as recommended (2026-12-06); recorded in `docs/decisions.md` as decisions 46 (D), 47 (A), 48 (B), 49 (E) and 50 (C).

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| A | There are no phone artboards for the web app; the iPhone artboards are for the native app. | A responsive version of the web artboards: same tokens, components and copy, with a bottom tab bar (Today, History, Settings) and a sync and Lock row at the top of Settings. No new design files. | 04.3 |
| B | The weekday reminder was a local notification of the native app. A PWA can't schedule notifications; it needs Web Push from the server (VAPID keys, a subscriptions table, a Worker cron, the user's timezone). | Leave reminders out of this milestone and add them as their own milestone later if wanted. The rest of the app does not depend on them. | — |
| C | iPhone users must add the app themselves (Share, Add to Home Screen); Chrome and Edge can show an install prompt. | A Settings row "Install app": on Chrome and Edge a button that opens the browser's prompt, on iPhone Safari the two-step instruction, hidden when already installed. New `en.json` keys. | 04.5 |
| D | Acceptance milestone 4 is the iPhone app, and milestone 5 assumes an iPhone approves a new browser with a push. | `docs/acceptance.md` milestone 4 becomes this PWA milestone; the iPhone milestone moves to "Deferred". Milestone 5 is reworded when it starts (a browser approves another browser from Settings). | 04.1 |
| E | A service worker could serve an old, or tampered, app for longer than a page load would. | Network first for `index.html`, cache only as the offline fallback; hashed assets cache first (their names change every build); a new build takes over on the next launch. The CSP and SRI of milestone 3 stay as they are. | 04.4 |

## Deliverables

- `apps/web/public/manifest.webmanifest`, icons, `index.html` tags
- Phone layout in the existing CSS modules
- `apps/web` service worker, generated at build with the asset list; registration in `main.tsx`
- Settings install row; `docs/acceptance.md` update
- Playwright tests for the manifest, the service worker cache contents, offline launch and the phone viewport

## Acceptance criteria

- [ ] Chrome or Edge on the laptop offers to install Tenggo; the installed app opens in its own window with the Tenggo icon and name.
- [ ] On the iPhone, Add to Home Screen gives the Tenggo icon, and the app opens full screen (no Safari bars), in both themes.
- [x] After one online visit, the installed app opens with the network off and unlocks with the passphrase; entries written offline sync after reconnect.
- [x] The service worker cache holds only same-origin build files; a Playwright test lists the cache and finds no API response and none of the sample entry text.
- [ ] At a phone width (390 × 844) every milestone 3 screen works with no horizontal scroll, inputs don't zoom the page, and nothing sits under the notch or the home indicator.
- [ ] Passkey unlock works in the installed iPhone app, or the app falls back to the passphrase with the existing copy.
- [ ] CSP and SRI from milestone 3 still pass; a new deploy reaches the installed app on its next launch.
- [ ] The owner installs it on the iPhone and the laptop and uses it.

Standing rules:

- [x] No plaintext entry content, passphrase, key or recovery key in logs, caches, URLs or emails.
- [x] All UI text comes from `docs/strings/en.json` keys.
- [x] All colors, type, spacing and radii come from `packages/ui-tokens`.
- [x] Types check and lint pass in every package.

Automated checks done 2026-12-06 (`e2e/install.spec.ts`, `offline.spec.ts`, `phone.spec.ts`, `diary.spec.ts`). The open items need real hardware and are the owner's UAT, deferred by the owner: install on the iPhone and the laptop, both themes, notch and home indicator, passkey in the installed app, a new deploy reaching the installed app. After the UAT, tick them and set `Status: done`.

## Steps

One commit each, pushed after each:

- [x] 04.1 `docs: switch milestone 4 to pwa and desktop install` (decision D; this contract, `deferred-ios.md`, `docs/spec.md` copy)
- [x] 04.2 `feat(web): add web app manifest, icons and home screen tags`
- [x] 04.3 `feat(web): add phone layout with bottom tabs and safe areas` (decision A)
- [x] 04.4 `feat(web): add app shell service worker and persistent storage` (decision E)
- [x] 04.5 `feat(web): add install hint in settings` (decision C)
- [x] 04.6 `test(web): cover install, offline launch and phone layout` (sets `Status: done` after the owner's install check)
