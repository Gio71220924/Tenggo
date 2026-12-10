# Tenggo screen inventory

What each screen in the design does: its route, the data it shows, what it reads and writes, and every state it must handle. The design canvas shows how each screen looks. This file explains how it works.

- **Design:** the artboard files are in `docs/design/screens/` (one `.dc.html` per screen, dark and light). Open the canvas link in `CLAUDE.md` to see them rendered. Each artboard's state switches (listed under **Design states**) live in its `data-props`.
- **Copy:** every string is in `docs/strings/en.json`. Use the keys, never retype text from the mockups.
- **API:** paths are under `/v1`, as in the spec's API table.

## Rules that apply to every screen

1. **Local first.** Screens read decrypted entries from the in-memory store, which is filled from local storage (`expo-sqlite` on iPhone, IndexedDB on web). They never wait on the network to show data. The sync engine in `packages/core` talks to the API in the background.
2. **Writes go to the outbox.** Saving, editing and deleting write locally, then queue a request. The UI shows the change at once.
3. **Locked means no data.** When the app locks, the vault key and every decrypted value leave memory, and the app routes to the lock screen. No screen below the lock gate may render while locked.
4. **Four states to design for on every data screen:**
   - **Empty:** there's nothing to show yet (first use, a filter with no results).
   - **Loading:** only on first unlock, while local data is decrypted. Show the screen layout with no content. Never a spinner longer than the decrypt itself.
   - **Error:** a request failed. Show the matching copy from `en.json`. Never show raw error text or status codes.
   - **Offline:** reads and normal writes keep working through the outbox. Actions that need the server (create recovery key, approve a device, change passphrase, delete all data, remove a device) are disabled and show the offline copy.
5. **Sync status (web):** the sidebar line `status.syncedAgo` shows the last successful pull and the number of active devices from `GET /devices`.

## Navigation map

**iPhone** (Expo Router, native tabs and native stack):

```
(locked)/            Main → passphrase, recovery
(onboarding)/        setup, sign-in
(tabs)/today/        index, new (sheet), add-app (sheet)
(tabs)/history/      index, [date]
(tabs)/settings/     index, approve/[requestId] (sheet), change-passphrase,
                     recovery-key, recovery-key/new, devices/[id]/remove (sheet),
                     export, delete-data
```

**Web** (Vite + React Router):

```
/unlock  /setup  /approve  /recover
/today   /today/apps (dialog)
/history  /history?date=YYYY-MM-DD  (delete is a dialog)
/settings  /settings/approve/:requestId (dialog)  /settings/passphrase
/settings/recovery-key  /settings/recovery-key/new
/settings/devices/:id/remove (dialog)  /settings/export  /settings/delete
```

Routing rule on launch: no account on this device → `setup` (iPhone also offers `sign-in`). Account but locked → lock screen. Pending approval for this device → `sign-in` waiting step (iPhone) or `/approve` (web).

## iPhone screens

| Screen (artboard) | Route | Shows | Reads / writes | States |
| --- | --- | --- | --- | --- |
| Lock (`Main`) | `(locked)/` | App mark, tagline, a reminder line if today has no entry, three trust points | Local: whether today has an entry (read from a small unencrypted flag the app keeps per day, no content). Keychain item via Face ID | Face ID succeeds → Today. Face ID cancelled → stay. Keychain item unreadable (biometrics changed) → `passphrase` with reason `face id changed`. "Use Passcode" uses the device passcode fallback of LocalAuthentication |
| Enter passphrase (`UnlockPassphrase`) | `(locked)/passphrase` | Passphrase field, reason line | Local: Argon2id → `kek` → unwrap device secret. Then `POST /auth/token`. On success writes a fresh Keychain item | **Design states:** reason = face id changed, face id off; error = none, wrong, locked. Wrong: count down tries. Locked: countdown from the server's `retryAfter`. Offline: unlock still works locally; token refresh waits |
| Recovery (`Recovery`) | `(locked)/recovery` | Recovery key field, new passphrase fields, then the new recovery key once | `POST /recovery/start` (recovery auth key) → recovery wrap. Local unwrap. `POST /recovery/complete` with new salt, auth hash, new recovery wrap | **Design states:** showError, stage = form, done. Wrong key: `recovery.wrongIos`. Offline: submit disabled. Done: key shown once, Open Tenggo disabled until the saved checkbox is ticked |
| Setup (`Setup`) | `(onboarding)/setup` | 4 steps: account, verify email, recovery key, Face ID | Step 1: local checks only (12+ characters, match). Step 2: `POST /accounts/email-code`, then `POST /accounts` with the code, salt, auth hash, recovery wrap and first device (keys made locally). Step 3: shows the key made in step 2. Step 4: writes the Keychain item | **Design states:** step = 1 to 4; code = empty, typed, wrong, expired. Resend locked 60 s. Wrong code: tries left from the server. Expired: Verify disabled, Send New Code enabled. Email already registered: same response as success (no account probing), the code email tells the owner instead. Offline: Continue on step 1 disabled with offline copy |
| Sign in (`SignIn`) | `(onboarding)/sign-in` | Email and passphrase, then the approval code and countdown, then the result | `POST /auth/prelogin`, local Argon2id, `POST /auth/login` (registers this device as pending). Poll `GET /devices/:id/status` every 3 s until approved, denied or expired. Approved: open the sealed vault key, then `POST /auth/token`, then first full pull | **Design states:** stage = form, wrong passphrase, waiting, approved, denied. Expired (5 min): show `signIn.notApproved` with Try Again. Offline while waiting: keep the countdown, resume polling on reconnect |
| Today (`Today`, `TodayLogged`) | `(tabs)/today` | Date, today's entry or the three prompts, reminder row, this week's progress, yesterday's summary | Local entries only | Not written (`Today`). Written (`TodayLogged`) with Edit Entry. Empty account: no "Yesterday" card. Weekend or day off: progress counts weekdays only, `day_off` items excluded |
| New entry (`NewEntry`) | `(tabs)/today/new` (sheet). Same screen edits an existing day with `?date=` | Three sections, timer, privacy note | Writes one `entry` item (encrypted) to the outbox on Save. Software chips come from the `app_list` item | Unsaved changes on Cancel: confirm discard. Save offline: saved locally, synced later. Conflict (409): merge rules in the spec, no dialog |
| Add app (`AddApp`) | `(tabs)/today/add-app` (sheet) | Searchable list of the user's software, add new | Reads and writes the encrypted `app_list` item | **Design states:** preview = list, new name, already added. No match: `addApp.noMatch` plus the add row. Duplicate (case-insensitive): `addApp.duplicate`, no add |
| History (`History`, `HistoryMenu`, `HistoryEmpty`) | `(tabs)/history` | Month calendar with logged and missed dots, search, entry list, filter, menu | Local entries; search and filter run on decrypted data in memory | **Design states:** menuOpen. Empty account: `HistoryEmpty`. Search with no results: `history.noMatch`. Month with no entries: calendar shows only missed dots |
| Entry detail (`EntryDetail`) | `(tabs)/history/[date]` | One day's entry, instruction checkboxes, Edit, Delete | Ticking an instruction updates the entry item (outbox) | Entry deleted on another device while open: go back to History. Missing date: back to History |
| Delete entry (`EntryDeleteConfirm`) | Action sheet from Entry detail | Confirmation, then a toast with Undo | Tombstone goes to the outbox and waits 5 s (the Undo window) before it is sent | **Design states:** stage = confirm, deleted; openInstruction; offline (toast says it syncs later) |
| Settings (`Settings`) | `(tabs)/settings` | Pending request banner, security rows, devices, reminders, data | `GET /devices` for devices and pending requests. Reminder and Auto-Lock are local settings | Pending request: banner opens `approve/[id]`. Offline: device list from the last fetch, marked with the sync status, remove and approve disabled |
| Approve device (`ApproveDevice`) | `(tabs)/settings/approve/[requestId]` (sheet, also opened from the push) | Requesting browser, location, time, code to compare | Computes the code locally from the request's public keys. Face ID, then `POST /devices/:id/approve` with the vault key sealed to the new device and signed. Deny: `POST /devices/:id/deny` | **Design states:** result = pending, approved, denied. Request expired: show it as expired, no buttons. Offline: buttons disabled |
| Change passphrase (`ChangePassphrase`) | `(tabs)/settings/change-passphrase` | Current and new passphrase fields | Local: derive old `authKey`, new salt and keys. `PUT /account/passphrase`. Rewrite the local wrap | **Design states:** stage = form, done. Wrong current passphrase: server 401, show `lock.unlockPassphrase.wrong`. Offline: submit disabled |
| Recovery key (`RecoveryKey`) | `(tabs)/settings/recovery-key` | Hidden key, Show with Face ID, save actions, Create New Key | The recovery key is kept in the Keychain after setup so it can be shown again; the server never has it | **Design states:** revealed. Hide again when the screen loses focus |
| New recovery key (`NewRecoveryKey`) | `(tabs)/settings/recovery-key/new` | What happens, Create with Face ID, then the new key once | Local: new recovery key and vault key rotation. `POST /vault/rotate` (all items re-encrypted, new seals, new recovery wrap) as one batch | **Design states:** stage = confirm, done; offline. Rotation fails midway: nothing is committed (the batch is atomic); show the error and keep the old key |
| Remove device (`RemoveDevice`) | `(tabs)/settings/devices/[id]/remove` | Device name, last unlock, "someone else may have used it" toggle | `DELETE /devices/:id`, with `rotate=true` when the toggle is on (then the client runs the rotation and `POST /vault/rotate`) | **Design states:** stage = confirm, done; someoneElse. Done with someoneElse: offer Change Passphrase |
| Export (`Export`) | `(tabs)/settings/export` | Format (PDF, JSON), range, warning | Local only: build HTML or JSON in `packages/core`, `expo-print`, then `expo-sharing` | Range with no entries: disable Export and say so. Large range: build off the main thread |
| Delete all data (`DeleteData`) | `(tabs)/settings/delete-data` | What gets removed, type DELETE, Face ID | Fresh `authKey`, then `DELETE /account`. Then wipe local storage and Keychain | **Design states:** stage = form, done. Offline: disabled. Done: Start Over goes to Setup |
| Reminder (`ReminderNotification`) | Local notification, category with three actions | Title, body, actions | Write Now opens `today/new`. Remind Me in 1 Hour reschedules locally. Skip Today writes an encrypted `day_off` item | **Design states:** view = banner, long press. Cancelled for the day once an entry is saved |

## Web screens

| Screen (artboard) | Route | Shows | Reads / writes | States |
| --- | --- | --- | --- | --- |
| Unlock (`WebUnlock`, `WebUnlockErrors`) | `/unlock` | Signed-in email or email field, passkey button, passphrase field, three notes | Known browser: unwrap the local device secret with the passkey PRF or the passphrase `kek`, then `POST /auth/token`. New browser: `POST /auth/prelogin`, Argon2id, `POST /auth/login`, then `/approve` | **Design states:** newBrowser; error = none, wrong passphrase, too many tries, passkey failed, passkey unsupported |
| Waiting for approval (`WebApprove`) | `/approve` | Code to compare, steps, countdown | Poll `GET /devices/:id/status` every 3 s. Approved: open the seal, wrap the device secret locally, first full pull | **Design states:** status = waiting, approved, denied. Expired: back to Unlock with a note. Tab closed while waiting: the request just expires |
| Recover (`WebRecovery`) | `/recover` | Recovery key, new passphrase, then the new key once | Same as iPhone Recovery | **Design states:** showError; stage = form, done |
| Setup (`WebSetup`) | `/setup` | 4 steps: account, confirm email, recovery key, passkey (optional) | Same as iPhone Setup. Step 4: WebAuthn registration with the PRF extension; if PRF is missing, skip with `setup.passkey.prfNote` | **Design states:** step = 1 to 4; code = empty, typed, wrong, expired |
| Today (`WebToday`) | `/today` | The day's form, this week, yesterday, reminder info | Local entries; autosave to the outbox a moment after typing stops | Saved line after each save. Offline: saved locally, sync status shows it. Conflict: merge, no dialog |
| Add app (`WebAddApp`) | `/today/apps` (dialog) | As iPhone | As iPhone | **Design states:** preview = list, new name, already added |
| History (`WebHistory`, `WebHistoryEmpty`) | `/history`, selected day in `?date=` | Calendar, search, list, the selected entry on the right | Local entries | Empty account: `WebHistoryEmpty`. No match. Selected date with no entry: show the missed-day state |
| Delete entry (`WebDeleteEntry`) | Dialog on History | As iPhone | As iPhone (5 s outbox delay) | **Design states:** stage = confirm, deleted; openInstruction; offline |
| Settings (`WebSettings`) | `/settings` | As iPhone, with passkey and Auto-Lock choices | `GET /devices` on load (this is how the web learns about pending requests) | **Design states:** pendingRequest. Offline: list from the last fetch, actions disabled |
| Approve iPhone (`WebApproveDevice`) | `/settings/approve/:requestId` (dialog) | Requesting iPhone, code, passphrase field | Re-derive with the passphrase (presence check), then `POST /devices/:id/approve` or `/deny` | **Design states:** result = pending, approved, denied |
| Change passphrase (`WebChangePassphrase`) | `/settings/passphrase` | Fields and four info rows | As iPhone; this browser rewraps its local secret | **Design states:** stage = form, done |
| Recovery key (`WebRecoveryKey`) | `/settings/recovery-key` | Hidden key, passphrase to reveal | The web does not keep the recovery key. Reveal is available only on the browser that created it during Setup, where it stays wrapped by the device secret; elsewhere show only Create a New Key | **Design states:** revealed |
| New recovery key (`WebNewRecoveryKey`) | `/settings/recovery-key/new` | As iPhone, passphrase instead of Face ID | As iPhone | **Design states:** stage = confirm, done; offline |
| Remove device (`WebRemoveDevice`) | `/settings/devices/:id/remove` (dialog) | As iPhone, plus the passphrase (decision 92) | As iPhone, with the passphrase's `authKey` | **Design states:** stage = confirm, done; someoneElse |
| Export (`WebExport`) | `/settings/export` | Format, range, warning | Local only: same HTML from `packages/core` in a print view, or a JSON download | Range with no entries: disabled |
| Delete all data (`WebDeleteData`) | `/settings/delete` | As iPhone, passphrase instead of Face ID | As iPhone, then clear IndexedDB | **Design states:** stage = form, done |

## Export files

| Artboard | What it is |
| --- | --- |
| `ExportPdfCover` | Page 1 of the PDF: range, export time, counts, contents table |
| `ExportPdfDay` | One page per day. Footer warning on every page |
| `ExportJson` | The JSON file, schema version 1, with field notes |

## Gaps closed here (not in the spec yet)

- **Push token.** There is no separate endpoint. The iPhone sends `pushToken` in the body of `POST /accounts`, `POST /auth/login` and `POST /auth/token`; the server stores the latest one on the device row.
- **Today's "not written" line on the lock screen** needs one bit per day without decrypting. Keep it in local storage as `lastLoggedDate` (a date string only, written on save, cleared on lock-out and wipe).
- **Email already registered at Setup.** `POST /accounts/email-code` answers the same way for new and existing emails, so nobody can probe which emails have accounts. For an existing email, the message says someone tried to create an account with it, instead of sending a code.
- **Recovery key on web.** The design shows it on web Settings. Only the browser that ran Setup can reveal it; other browsers offer Create New Key only.
