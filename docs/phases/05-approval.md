# Phase 05 — Device approval, browser to browser (`apps/web`)

Status: done

## Goal

A second browser (or the installed app on another device) signs in with email and passphrase, waits, and opens the diary once a browser that already has Tenggo approves it with the passphrase after comparing the same 6-digit code.

## In scope

- New-browser sign in: Setup's "Unlock instead" opens Unlock in its new-browser state (email and passphrase). `POST /auth/prelogin`, Argon2id, `POST /auth/login`, then `/approve`.
- `/approve` (`WebApprove`): the code computed locally from this browser's keys, steps, a 5-minute countdown, polling `GET /devices/:id/status` every 3 s. Approved: open the seal, wrap the device seed under the passphrase key, store the device, first full pull, open Today. Denied and expired states.
- Settings: a "New browser wants access" banner for each pending request, and the approve dialog (`WebApproveDevice`): device, requested time, the code computed locally from the request's public keys, passphrase field. Approve: re-derive with the passphrase (presence check), seal the vault key to the new device, sign, `POST /devices/:id/approve`. Deny: `POST /devices/:id/deny`. Approved and denied results.
- New `en.json` keys where the copy names the iPhone (decision C).
- `docs/acceptance.md` milestone 5 reworded (decision A); the iPhone halves move to "Deferred: iPhone native".

## Out of scope

- iPhone approving a browser, browser approving an iPhone, push (deferred with the native app).
- The recovery key path from `/approve` (milestone 6); the link stays hidden until then (decision E).
- Security emails for device requests (milestone 7).
- Switching accounts on a browser that already has one.

## Open decisions (answer before the step that needs them)

All approved by the owner as recommended (2026-12-06); recorded in `docs/decisions.md` as decisions 51 (A), 52 (B), 53 (C), 54 (D), 55 (E, which also hides "Change Passphrase" after a deny), 56 (F) and 57 (G).

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| A | Milestone 5 assumes an iPhone on one side; the iPhone app is deferred. | Milestone 5 becomes browser to browser. Acceptance: a new browser waits, an existing browser approves from Settings with the passphrase, the new browser opens the diary; the swapped-key test; deny and expiry leave nothing decrypted. The iPhone criteria move to "Deferred". | 05.1 |
| B | Without the iPhone app there is no push, so nothing tells the old browser a request is waiting. | As the spec says for web: the request shows when Settings loads. While Settings is open it refreshes the device list every 5 s and when the window regains focus. The new browser's steps tell the user to open Settings there. No Web Push. | 05.3 |
| C | The `webApprove` and `approveDevice.web` copy says "iPhone" ("Confirm it's you from your iPhone", "Approve new iPhone?"). | New keys for the browser-to-browser copy, for example "Confirm it's you from a browser that already has Tenggo.", "Open Tenggo in that browser and go to Settings.", "Click \"New browser wants access\".", "Approve new browser?". Existing iPhone keys stay for later. | 05.1 |
| D | The approve dialog design has an "Approximate location" row; the API stores no location. | Leave the row out. Storing an IP location adds personal data the server doesn't need; the code comparison is the real check. | 05.3 |
| E | `/approve` links "Use your recovery key", which is milestone 6. | Hide the link until milestone 6, as decision 43 did for Settings rows. | 05.2 |
| F | The new browser needs the passphrase key after approval to wrap its device seed, up to 5 minutes later. | Derive once at sign in and keep only the derived key and the device seed in memory while waiting; drop the passphrase string right away. Nothing goes to IndexedDB until approved, so deny, expiry and a closed tab leave nothing behind. | 05.2 |
| G | Presence check on the approving browser: passphrase or passkey (spec). The design shows only the passphrase field. | Passphrase only, as designed. It proves presence by unwrapping this browser's device seed locally; the approval is signed with that device's key. | 05.3 |

## Deliverables

- `apps/web`: Unlock new-browser state, `/approve` screen, Settings banner and approve dialog, `lib` functions for sign in, waiting and approving (crypto calls only through `@tenggo/core`)
- `docs/strings/en.json` keys, `docs/decisions.md` entries, `docs/acceptance.md` update
- Playwright: two browser contexts covering approve, deny, expiry and a swapped public key

## Acceptance criteria

- [x] A new browser signs in with email and passphrase, waits on `/approve`, and shows a 6-digit code; the existing browser's Settings shows the request with the same code; approving with the passphrase opens the diary on the new browser with every entry.
- [x] Both sides compute the code from the keys; a Playwright test where the approver's device list carries a swapped public key shows a different code on each side.
- [x] Deny and expiry both leave nothing decrypted and nothing stored on the waiting browser (IndexedDB checked in the test); the waiting screen shows the denied or expired state.
- [x] A wrong passphrase on the approving browser approves nothing and shows the existing wrong-passphrase copy.
- [x] Offline, the approve and deny buttons are disabled (screens.md).
- [x] The newly approved browser can lock, unlock with the passphrase, and add a passkey.

Standing rules:

- [x] No plaintext entry content, passphrase, key or recovery key in logs, caches, URLs or emails.
- [x] All UI text comes from `docs/strings/en.json` keys.
- [x] All colors, type, spacing and radii come from `packages/ui-tokens`.
- [x] Types check and lint pass in every package.

Verified 2026-12-06 by `e2e/approval.spec.ts` (two browser contexts: approve, wrong passphrase, deny, swapped key, offline buttons, expiry, lock and unlock, passkey through a virtual authenticator with PRF), plus `pnpm test`, `pnpm typecheck` and `pnpm lint`. The other specs now scope their D1 counts to their own account, since this spec adds an entry to the shared local D1.

## Steps

One commit each, pushed after each:

- [x] 05.1 `docs: reword milestone 5 for browser to browser approval` (decisions A to G, `en.json` keys)
- [x] 05.2 `feat(web): sign in on a new browser and wait for approval`
- [x] 05.3 `feat(web): approve or deny a new browser from settings`
- [x] 05.4 `test(web): cover approval, swapped key, deny and expiry` (sets `Status: done`)
