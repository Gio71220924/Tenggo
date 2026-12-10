# Phase 10 — Security hardening, stage 2: device roster (`packages/core`, `apps/web`, `apps/api`)

Status: in-progress

## Goal

A malicious server can no longer add a device of its own to the devices a rotation seals to (audit A3), or hand a device a rotated vault key of its own (audit A2, rotation half). The remaining audit items get an answer: B9 is decided, and the C6 race fixes get tests that force the race.

## Threat model for this phase

The attacker is the server alone: it can change any row, reply or list, but holds no vault key. A server working with a device that was removed but not rotated away already shares that device's vault key; that case stays out of scope and is written into the spec's threat table.

## In scope

- A3: a device roster, authenticated with a key derived from the vault key. Only the vault key's holders (the account's trusted devices) can make or change it; the server stores it as an opaque blob.
- A2 (rotation half): a rotation proof, authenticated with the old vault key, that binds the new key version to a hash of the new vault key. A device adopts a picked-up key only if the proof checks under the key it already holds.
- Approval, device removal and rotation update the roster; a rotation seals only to devices in the verified roster.
- Existing accounts get a roster once (decision K).
- C6: tests that force the approval-versus-rotation and the lost-recovery races, instead of only checking the end state.
- B9: decision L.

## Out of scope

- A server colluding with a removed, not rotated-away device (see the threat model).
- The iPhone app.

## Deliverables

- `docs/crypto/crypto-spec.md` §9 roster MAC and §10 rotation proof; `docs/crypto/test-vectors.json`
- `packages/core`: roster encode, MAC and verify; rotation proof; vectors pass
- `apps/api`: migration `0004` (roster and rotation proof on `accounts`); `GET /v1/roster`; approve, remove and rotate carry the new roster (and rotate the proof); the status reply carries the proof
- `apps/web`: a verified roster kept in IndexedDB; approve, remove and rotate write it; rotation seals to roster devices only; pick-up checks the proof; Settings marks devices not in the roster (decision M)
- `docs/decisions.md`, `docs/spec.md` (API table, threat table), `docs/strings/en.json` if decision M needs copy

## Open decisions (answer before the step that needs them)

All approved by the owner as recommended (2026-12-10).

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| J (decision 95) | How the roster and the proof are authenticated. | A keyed BLAKE2b-256 MAC with subkeys of the vault key (`tenggo/roster/v1`, `tenggo/rotation/v1`), not Ed25519 signatures. Against the server alone both are equally strong (it has neither), and a MAC needs no chain of signers to verify. Signatures would only help against a removed device, which is out of scope. | 10.1 |
| K (decision 96) | Accounts made before this phase have no roster. | The first trusted device that unlocks after the update builds roster v1 from the server's current active list once (trust on first use) and shows it in Settings. Only the preview's owner has accounts today. | 10.4 |
| L (decision 97) | B9: offline guessing against a copied IndexedDB is bounded only by Argon2id (ops 3, 64 MiB) and the 12-character minimum. | Keep as accepted and documented: no setting removes offline guessing, only slows it. A stronger default (for example 256 MiB) risks failing on low-memory phones and in the browser's WASM memory; revisit with the iPhone app. | 10.5 |
| M (decision 98) | The device list in Settings comes from the server and could show a phantom device as active. | Settings shows a device that is active on the server but not in the verified roster with a "Not verified" label (new `en.json` key) and offers only Remove for it. | 10.4 |

## Acceptance criteria

- [ ] `packages/core` reproduces the roster MAC and rotation proof vectors; a roster or proof changed in any byte fails to verify.
- [ ] A rotation seals only to devices in the verified roster: a device the server adds directly to `devices` gets no seal, and the server's check makes the rotation fail rather than include it (test).
- [ ] A device adopts a picked-up vault key only with a valid rotation proof under its current key: a server-made key with a forged or missing proof is ignored and logged by name (test).
- [ ] Approve, remove and rotate leave the server holding a roster that verifies under the current vault key and lists exactly the trusted devices (test).
- [ ] An account from before this phase gets roster v1 on the first unlock after the update (test).
- [ ] The approval-versus-rotation race and the lost recovery are forced in tests, and each fails on the code before 09.7.
- [ ] Decision L is recorded; the spec's threat table no longer lists A2 and A3 as open, and lists the out-of-scope collusion case.

Standing rules:

- [ ] Crypto only in `packages/core`. No plaintext entry content, passphrase, key or recovery key in logs, caches, URLs, emails or pushes.
- [ ] All UI text comes from `docs/strings/en.json` keys.
- [ ] Types check and lint pass in every package.

## Steps

One commit each, code and its tests together, pushed after each:

- [x] 10.1 `docs: specify the device roster and rotation proof` (crypto-spec §9 and §10, vectors, decisions J to M)
- [ ] 10.2 `feat(core): add the device roster and rotation proof`
- [ ] 10.3 `feat(api): store the roster and the rotation proof`
- [ ] 10.4 `feat(web): seal rotations to the verified roster and check rotation proofs`
- [ ] 10.5 `test(api): force the approval and recovery races` (and decision L in the docs; sets `Status: done`)
