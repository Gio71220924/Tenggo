# Phase 06 — Recovery and lifecycle, web (`apps/web`)

Status: done

## Goal

On the web, the owner can recover with the recovery key, change the passphrase, see and replace the recovery key (rotating the vault key), remove a device, delete all data, and export a PDF, and every other browser follows those changes on its next contact.

## In scope

- `/recover` (`WebRecovery`): recovery key and new passphrase, then the new recovery key once. Links from Unlock ("Forgot your passphrase?") and from `/approve`.
- `/settings/passphrase` (`WebChangePassphrase`).
- `/settings/recovery-key` (`WebRecoveryKey`) and `/settings/recovery-key/new` (`WebNewRecoveryKey`), with the vault key rotation.
- `/settings/devices/:id/remove` (`WebRemoveDevice`), with and without "someone else used it" (rotation).
- `/settings/delete` (`WebDeleteData`).
- PDF export in `/settings/export` (`WebExport`, `ExportPdfCover`, `ExportPdfDay`).
- Every browser: wipe local data when the API says the device is removed or the account is gone; pick up a rotated vault key on the next sync.
- Settings rows for all of the above; `docs/acceptance.md` milestone 6 reworded for the web (decision A).

## Out of scope

- The iPhone halves (deferred with the native app).
- Purging account tombstones after 30 days: a scheduled job, with the D1 backups in milestone 7. Until then tombstones stay, which keeps the wipe signal at least 30 days.
- Security emails (milestone 7).

## Open decisions (answer before the step that needs them)

All approved by the owner as recommended (2026-12-06); recorded in `docs/decisions.md` as decisions 58 (A), 59 (B), 60 (C), 61 (D), 62 (E), 63 (F), 64 (G), 65 (H) and 66 (I).

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| A | Milestone 6 says "on both platforms". | Reword for the web; the iPhone halves move to "Deferred: iPhone native", as in milestone 5. | 06.1 |
| B | Recovery on a browser that already has a device (forgotten passphrase): `POST /recovery/complete` always registers a new device, so the old row would stay active forever. | After recovery, replace the local device record (items stay: same vault key) and, with the new session, remove the old device row (`DELETE /devices/:old`). | 06.2 |
| C | Only the setup browser can reveal the recovery key (decision 39). After a recovery or a new key made elsewhere, that copy is stale and would show a key that no longer works. | The browser that makes a key keeps the wrapped copy (setup, recovery, new key). Before revealing, it checks the copy against the server (`POST /recovery/start` with the copy's recovery auth key); if that fails it drops the copy and shows only Create a New Key. A stale copy costs one counted recovery failure, once. Reveal needs the network. | 06.4 |
| D | How a rotation runs on the web. | Online only. Sync first; if the outbox still holds changes, stop with the request-failed copy. Pull, re-encrypt every live item under vault key version + 1, seal it to every active device (public keys from `GET /devices`), make the new recovery key and wrap, one `POST /vault/rotate`. On success store the new seal and recovery copy, reset the sync cursor and pull again. On 409 nothing was committed: show the error, keep the old key. | 06.4 |
| E | How other browsers follow a rotation, including one that was offline. | When a pull brings an item with a newer key version, or a push answers `vault_rotated`, fetch this device's new seal from `GET /devices/:id/status` (it returns the current seal for an active device), open and store it, re-encrypt queued outbox changes under the new key, and sync again. | 06.4 |
| F | "A removed device wipes its local data on next contact." | Any `401 device_removed` (token, status, sync) wipes IndexedDB and memory and opens Setup. Changes still queued on that device are lost, since it can no longer push; accepted. The same path covers a passphrase change elsewhere (decision 36: the browser signs in again with approval) and Delete all data. | 06.3 |
| G | PDF on the web: `screens.md` says "the same HTML from `packages/core` in a print view", but a core HTML string needs inline styles, which the strict CSP forbids. | A print-only route rendered by React from core's export data (`buildExportJson` entries and stats), styled to the PDF artboards with a CSS module; the browser's Save as PDF makes the file. The not-encrypted warning and page numbers go in `@page` margin boxes, so they repeat on every page. A core HTML builder waits for the native app. | 06.7 |
| H | Change passphrase: a typo in the current passphrase would count against the server's login limit. | Check the current passphrase locally first (unwrap this browser's seed), then `PUT /account/passphrase`, then rewrap the seed under the new key. The passkey wrap stays valid (it doesn't use the passphrase). | 06.3 |
| I | `/approve` says "Lost your iPhone?". | New key `webApprove.lostDeviceBrowser`: "Can't reach your other browser?". Everything else has web copy already. | 06.1 |

Scope change approved by the owner on 2026-12-07 (decision 67): `POST /vault/rotate` takes the new recovery key's `recoverySalt` and `recoveryAuthHash` (core wire schema, API batch, API tests), every rotation makes a new recovery key, and Remove device with rotation ends by showing it once. Done in 06.4 and 06.5.

Decision G changed on 2026-12-07 (decision 68, owner's choice): the PDF is core's `buildExportHtml` document, printed with a constructed stylesheet; the CSP is unchanged.

## Deliverables

- `apps/web`: the six screens above, Settings rows, wipe and key pickup in the sync path, print view
- `docs/strings/en.json` key, `docs/decisions.md` entries, `docs/acceptance.md` update
- Playwright, one spec per step, against the local API

## Acceptance criteria

- [x] Recover with the recovery key on a new browser and on a locked one; the old key stops working and the new one is shown once; the browser opens the diary with every entry.
- [x] Create New Recovery Key rotates the vault key, re-encrypts every item, reseals to every active device and writes a new recovery wrap, in one batch. A browser that was offline during the rotation reads everything after it syncs, including a change it queued offline.
- [x] Remove device, with and without "someone else used it" (rotation); the removed browser wipes its local data on next contact.
- [x] Change passphrase; the new one unlocks this browser, the old one doesn't, and other browsers sign in again with one approval.
- [x] Delete all data removes every row for the account and wipes this browser; another browser wipes on its next contact.
- [x] Export PDF matches the export artboards, with the not-encrypted warning on every page; JSON still works.

Standing rules:

- [x] No plaintext entry content, passphrase, key or recovery key in logs, caches, URLs or emails.
- [x] All UI text comes from `docs/strings/en.json` keys.
- [x] All colors, type, spacing and radii come from `packages/ui-tokens`.
- [x] Types check and lint pass in every package.

Verified 2026-12-07 by `e2e/recovery.spec.ts`, `passphrase.spec.ts`, `rotation.spec.ts`, `removal.spec.ts`, `deletion.spec.ts` and `export.spec.ts`, plus `pnpm test`, `pnpm typecheck` and `pnpm lint`. The owner's UAT on the preview follows once the Worker with decision 67 is deployed.

## Steps

One commit each, code and its tests together, pushed after each:

- [x] 06.1 `docs: plan milestone 6 for the web` (decisions A to I, `en.json` key, acceptance)
- [x] 06.2 `feat(web): recover with the recovery key` (decision B)
- [x] 06.3 `feat(web): change passphrase and wipe removed devices` (decisions F, H)
- [x] 06.4 `feat(web): show and replace the recovery key with vault rotation` (decisions C, D, E, 67; includes the API change)
- [x] 06.5 `feat(web): remove a device, with optional rotation`
- [x] 06.6 `feat(web): delete all data`
- [x] 06.7 `feat(web): export pdf through a print view` (decision G; sets `Status: done`)
