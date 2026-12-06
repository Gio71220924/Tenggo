# Phase 01 — Core (`packages/core`)

Status: done

## Goal

A tested `packages/core` that reproduces every crypto test vector and holds the payload schema, merge rules and export builders, in a pnpm monorepo with typecheck, lint, test and CI.

## In scope

- Repo setup: pnpm workspaces, TypeScript strict, ESLint, Vitest with coverage, `.gitignore`, GitHub Actions CI.
- Crypto wrappers for every primitive in `docs/crypto/crypto-spec.md`, behind one `Sodium` interface, with the web adapter (`libsodium-wrappers-sumo` 0.8.4).
- Payload schema v1 for `entry`, `app_list`, `day_off` (zod).
- Merge rules: entry conflict, same-day entries, `app_list`, `day_off` (decisions 5 to 10).
- Export builders: JSON and HTML from the same entries.
- `packages/ui-tokens/src/print.ts` for export colors (decision 13).

## Out of scope

- Sync engine, outbox, local storage (milestones 2 and 3).
- iPhone adapter and on-device self-test (milestone 4, decision 2).
- Passkey PRF derivation and web recovery key wrap (decision 11).
- Any app in `apps/`.

## Deliverables

- `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.js`, `.gitignore`, `.github/workflows/ci.yml`
- `packages/core/src/**` and `packages/core/test/**`
- `packages/ui-tokens/src/print.ts`

## Acceptance criteria

From `docs/acceptance.md`, milestone 1:

- [x] Crypto wrappers for every primitive in `docs/crypto/crypto-spec.md`, behind one interface so the web and iPhone libsodium builds are interchangeable.
- [x] Vitest reproduces every value in `docs/crypto/test-vectors.json`: Argon2id master, `kek`, `authKey`, auth hash, item ciphertext, recovery key text and parsing, recovery master, wrap and auth keys, device key pairs, local wrap, seal opening, approval code, both signatures, fake salt, email code hash.
- [x] Tamper tests: one changed byte in the AAD, nonce or ciphertext fails decryption; a wrong `vkVersion` in the AAD fails.
- [x] Recovery key parser accepts lowercase, spaces, missing dashes and `O`, `I`, `L` look-alikes, and rejects 23 or 25 characters.
- [x] Payload schema v1 validated with a schema library (zod or valibot): `instructions` always a list, `softwareNote` null when blank.
- [x] Merge rules from the spec: later `editedAt` wins per text field; instructions merge by id with `done` winning; two same-day entries merge into the older id and tombstone the newer. Each rule has a test.
- [x] Export builders produce the same HTML and JSON from the same entries. The JSON matches the `ExportJson` artboard field for field.
- [x] Coverage of `packages/core` at 90% or more of lines.

Standing rules that apply to this phase:

- [x] No plaintext entry content, passphrase, key or recovery key in logs. (`packages/core` has no logging.)
- [x] Export text comes from `docs/strings/en.json` keys.
- [x] Export colors come from `packages/ui-tokens`.
- [x] Types check (`tsc --noEmit`) and lint pass in every package.

Check with: `corepack pnpm install`, `corepack pnpm test`, `corepack pnpm typecheck`, `corepack pnpm lint`.

## Commit

`feat(core): add crypto, payload schema, merge rules and export builders`
