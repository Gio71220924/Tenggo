# Deferred — iPhone native (`apps/ios`)

Status: deferred (owner chose PWA and desktop install first; needs the Apple Developer Program. Renumber when it is picked up.)

## Goal

The diary runs on a real iPhone through an EAS development build: set up or sign in, unlock with Face ID, write and edit entries offline-first, browse history, get the weekday reminder, with only ciphertext on the device.

## In scope

- `apps/ios`: Expo SDK 58, Expo Router with native tabs and native stack, `expo-glass-effect` on floating controls only, the iOS artboards in both themes, copy from `en.json`, styling from `@tenggo/ui-tokens`.
- Screens: Lock (`Main`), Enter passphrase (`UnlockPassphrase`, including "Face ID settings changed"), Setup (4 steps), Sign In (see decision B), Today and TodayLogged, New Entry (sheet, also edits a day), Add App (sheet), History (calendar, search, filter, menu, empty), Entry Detail, Delete with Undo, Settings (see decision D), the reminder notification.
- `packages/core`: a React Native libsodium loader (`react-native-libsodium`) behind the existing `Sodium` interface, and a debug-only crypto self-test that runs the test vectors on the device.
- Local storage in `expo-sqlite` (ciphertext rows and outbox, the same `SyncStore` as web); the device seed in the Keychain through `expo-secure-store` with `requireAuthentication`; Face ID through `expo-local-authentication`.
- Auto-lock when the app leaves the foreground; blurred app switcher snapshot.
- Local weekday reminder with Write Now, Remind Me in 1 Hour and Skip Today (`day_off` item).
- The spec's HIG checklist (`docs/spec.md`, "iOS and the HIG"), checked on the device.

## Out of scope

- Approving devices and the push for approval requests; completing a Sign In (milestone 5).
- Recovery, Recovery Key screen, New Recovery Key, Change Passphrase, Remove Device, Delete All Data, Export (milestone 6).
- Security emails, TestFlight, App Store, app icon variants (milestone 7).

## Open decisions (answer before the step that needs them)

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| A | Acceptance needs "a real iPhone through an EAS development build". There is no Mac here, so every native build runs on EAS, and installing a development build on an iPhone needs a paid Apple Developer Program membership. | The owner creates an Expo account and joins the Apple Developer Program (99 USD a year, the spec already lists it). JavaScript changes then load from the dev server on this laptop over Wi-Fi; a new EAS build is only needed when native modules change. Until then, steps that need no device (04.1, and the logic of later steps with Vitest) can go ahead. | 04.2 |
| B | Sign In on a new iPhone needs approval from another device, which is milestone 5. The owner's account already lives on the web, and Resend's test sender only mails the owner's own address, so the iPhone can't make a second real account either. | In milestone 4, Sign In goes as far as the waiting step (prelogin, Argon2id, `POST /auth/login`, code and countdown, polling); approval completes it in milestone 5. Development and acceptance run against the local API on this laptop over Wi-Fi with `EMAIL_TRANSPORT=test-outbox` (decision 41), where Setup can make test accounts. Daily use of the real account on the iPhone starts after milestone 5. | 04.6 |
| C | The iPhone keeps the recovery key in the Keychain so it can be shown again, but the Recovery Key screen is milestone 6. | Setup stores it in the Keychain behind Face ID now (separate item from the device seed); the screen that shows it comes in milestone 6. | 04.4 |
| D | Settings shows rows of later milestones. | As on web (decision 43): only rows that work now. Face ID unlock, Auto-Lock, Devices (read only), Reminders (on or off, time, Mon to Fri). Later rows come with their milestone. | 04.9 |
| E | Auto-Lock choices on iPhone. | Immediately (default, when the app leaves the foreground), 1, 5, 15 minutes, the same values as web; a local, unencrypted setting. | 04.9 |
| F | Tests for `apps/ios`: there is no simulator on Windows, and UI test tools for iOS need a Mac or a device farm. | Vitest for the app's pure logic (dates, drafts, history helpers, reminder scheduling rules, storage adapter against a fake SQLite). Screens and the HIG checklist are checked by hand on the iPhone, with a written checklist in this contract ticked per item. | 04.1 |
| G | Milestone 3 says the owner uses the web preview for 3 workdays before milestone 4 starts. | The owner waives it: milestone 4 starts now and the 3 workdays run alongside. Milestone 3 stays `in-progress` until they are done. | Before 04.1 |

## Deliverables

- `apps/ios/**` (Expo app, routes, screens, SQLite store, Keychain, Face ID, notifications, `eas.json`, `app.json`)
- `packages/core`: React Native sodium loader and the on-device self-test
- Vitest suite for `apps/ios` logic; on-device checklist below

## Acceptance criteria

From `docs/acceptance.md`, milestone 4:

- [ ] Setup and Sign In, Face ID unlock, Today, New Entry, History, Settings, matching the iOS artboards in both themes. (Sign In up to the waiting step, decision B.)
- [ ] Native tabs and native stack (no JavaScript tab bar or header); every item of the HIG checklist in the spec passes.
- [ ] The device seed is in the Keychain with `requireAuthentication`; enrolling a new face makes it unreadable and the app shows the "Face ID settings changed" passphrase screen.
- [ ] Auto-lock when the app leaves the foreground; the app switcher shows a blurred snapshot.
- [ ] Local reminder on weekdays at the chosen time, cancelled for the day once an entry is saved; the three notification actions work, and Skip Today writes a `day_off` item.
- [ ] The debug-only crypto self-test passes on a real iPhone with `react-native-libsodium`.
- [ ] Runs on a real iPhone through an EAS development build.

On-device HIG checklist (spec, "iOS and the HIG"):

- [ ] Native navigation: real tab bar, swipe-back, large-title collapse
- [ ] Glass only on floating controls
- [ ] Dynamic Type at the largest accessibility size: rows wrap, nothing truncates
- [ ] Reduce Transparency and Increase Contrast: solid surfaces, stronger separators
- [ ] Reduce Motion: cross-fades
- [ ] VoiceOver: icon buttons labelled, each entry one element
- [ ] Face ID: system prompt only, `NSFaceIDUsageDescription` set

Standing rules:

- [ ] No plaintext entry content, passphrase, key or recovery key in logs, crash reports, analytics, URLs, notifications or emails.
- [ ] All UI text comes from `docs/strings/en.json` keys.
- [ ] All colors, type, spacing and radii come from `packages/ui-tokens`.
- [ ] Types check and lint pass in every package.

## Steps

One commit each, pushed after each:

- [ ] 04.1 `chore(ios): scaffold expo app, native tabs, strings and tokens`
- [ ] 04.2 `feat(core): add react native sodium loader and device self-test` (first EAS development build; decision A)
- [ ] 04.3 `feat(ios): add sqlite store, keychain seed and lock state`
- [ ] 04.4 `feat(ios): add setup flow with face id`
- [ ] 04.5 `feat(ios): add lock screen with face id and passphrase unlock`
- [ ] 04.6 `feat(ios): add sign in up to the approval wait` (decision B)
- [ ] 04.7 `feat(ios): add today, new entry and add app`
- [ ] 04.8 `feat(ios): add history, entry detail and delete with undo`
- [ ] 04.9 `feat(ios): add settings` (decisions D, E)
- [ ] 04.10 `feat(ios): add weekday reminder with actions and day off`
- [ ] 04.11 `feat(ios): add background auto-lock and app switcher blur`
- [ ] 04.12 `test(ios): pass the hig checklist on device` (sets `Status: done`)
