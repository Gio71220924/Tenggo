# Tenggo

A private, end-to-end encrypted work diary for iPhone and web. Each workday the user answers three questions in about five minutes: what they did, what software they used, what instructions they were given. The server stores only ciphertext.

## Read before you write code

| File | What it decides |
| --- | --- |
| `docs/decisions.md` | Owner decisions that close gaps in the docs. Overrides `docs/spec.md` on technical points |
| `docs/spec.md` | Architecture: stack, key hierarchy, API, data model, sync, storage, export, HIG checklist, decisions, build order |
| `docs/crypto/crypto-spec.md` | Every crypto byte: KDF contexts, AAD strings, encodings, approval code. Overrides anything vaguer in the spec |
| `docs/crypto/test-vectors.json` | Expected outputs. `packages/core` must reproduce all of them |
| `docs/screens.md` | Every screen: route, data, API calls, states |
| `docs/acceptance.md` | What "done" means for each milestone |
| `docs/strings/en.json` | All UI copy, by key |
| `docs/design/screens/*.dc.html` | The design, one file per screen (dark and `Light`). HTML with `{{ }}` template holes; read the markup and inline styles for layout, sizes and colors |
| `docs/design/system/` | Brand book and tokens |
| `docs/assets/` | Logo SVGs, app icons, favicons, the Manrope font |
| `docs/accounts-and-secrets.md` | Accounts the owner creates and every secret's name |
| `docs/deploy.md` | How the milestone 3 preview is deployed (Worker `preview` env, Vercel) |

## Repo layout

```text
apps/ios            Expo SDK 58 app (Expo Router, native tabs, expo-glass-effect)
apps/web            Vite + React SPA (React Router), deployed to Vercel
apps/api            Cloudflare Worker (Hono) + D1 migrations
packages/core       crypto, payload schema, sync engine, merge rules, export builders
packages/ui-tokens  colors, type, spacing, radii (generated from the design system)
```

pnpm workspaces. TypeScript strict everywhere.

## Commands

Set these up in milestone 1 and keep them working:

- `pnpm install`
- `pnpm test` (Vitest in core and api, Playwright in web)
- `pnpm typecheck` and `pnpm lint`
- `pnpm --filter api dev` (wrangler dev with local D1)
- `pnpm --filter web dev`
- `pnpm --filter ios start` (Expo dev client)

## Hard rules

1. **Crypto lives only in `packages/core`.** Apps call its functions; they never import libsodium directly.
2. **Plaintext never leaves the device.** No entry text, passphrase, key, recovery key or code in requests (other than the documented fields), logs, crash reports, analytics, URLs, push payloads or emails.
3. **Never log request bodies** on the API.
4. **UI copy comes from `docs/strings/en.json`** keys. Don't retype text from the mockups. New copy gets a new key.
5. **Styling comes from `@tenggo/ui-tokens`.** No raw hex values in app code.
6. **iPhone uses native navigation** (expo-router native tabs and native stack). Glass only on floating controls. Follow the HIG checklist in the spec.
7. **Local first.** Screens read from local decrypted state; writes go to the outbox. Nothing waits on the network to render.
8. **Secrets** only through `wrangler secret`, `.dev.vars` (gitignored) and CI secrets. Never in `VITE_` or `EXPO_PUBLIC_` variables.

## How to work

- Build in milestone order from `docs/acceptance.md`. Finish and tick every box before starting the next.
- Milestone 1 starts with the test vectors as failing tests, then the code that makes them pass.
- If the docs disagree, `crypto-spec.md` wins for crypto, `screens.md` for behaviour, the design for looks. If a gap would change security or data, stop and ask the owner instead of guessing.

## Phases (contract)

One phase = one milestone from `docs/acceptance.md`. Each phase has a contract at `docs/phases/NN-<slug>.md`, written and approved by the owner BEFORE coding.

Flow:

1. Write the contract (acceptance criteria copied from the milestone in `docs/acceptance.md`, split into numbered steps) → owner approves.
2. Implement only what is in scope, one step at a time. Each step ends with one commit and a push (see Git).
3. Verify every acceptance criterion, plus `pnpm test`, `pnpm typecheck`, `pnpm lint`. Run them; don't assume.
4. Set contract `Status: done` in the last step's commit, push, and check CI is green.
5. Stop and report. Do not start the next phase without approval.

Scope change mid-phase: update the contract first, get approval, then continue.

Template:

```markdown
# Phase NN — <name>
Status: planned | in-progress | done

## Goal
One sentence: what exists after this phase that didn't before.

## In scope
- ...

## Out of scope
- ...

## Deliverables
- files / features / endpoints

## Acceptance criteria
- [ ] checkable item (command to run + expected result)

## Steps
One commit each, in order:
- [ ] NN.1 `<type>(<scope>): <subject>`
- [ ] NN.2 `<type>(<scope>): <subject>`
```

## Git

### Commit message

- English, Conventional Commits (commitizen): `<type>(<scope>): <subject>`
- Types: `feat` `fix` `refactor` `perf` `test` `docs` `style` `build` `ci` `chore` `revert`
- Scopes: `core` `api` `web` `ios` `ui-tokens` `docs`, or omit for repo-wide changes.
- Subject: imperative, lowercase, no trailing period, max 72 chars. Short, dense, clear.
- Body optional: explain *why*, not *what*. Breaking change: `feat!:` + `BREAKING CHANGE:` footer.
- NEVER add `Co-Authored-By`, "Generated with ...", or any AI attribution trailer, in commits or PRs.

Examples:

```text
feat(core): add entry key derivation from test vectors
feat(api): add encrypted entry sync endpoint
chore: set up pnpm workspaces
```

### When to commit & push

- One commit per step from the phase contract. A step is one coherent change: its tests and its code go in the same commit.
- Every commit is green: `pnpm test`, `pnpm typecheck` and `pnpm lint` pass before it is made. No WIP or deliberately failing commits (TDD's red run happens locally, not in history).
- Push right after each step's commit, so CI runs on every one. Tick the step in the contract in that same commit.
- Never commit secrets (`.dev.vars`, `.env`, keys, credentials).

## Links for the owner

These open in the owner's Claude account; you can't fetch them. The files in `docs/` are the copies to work from.

- Design canvas: https://claude.ai/artifact/DeA8yNs5MWxQAYR3dvfB6T
- Design system: https://claude.ai/artifact/HWCozURhw8Z4qJDVep6BY3
- Architecture spec (source of `docs/spec.md`): https://claude.ai/artifact/ARDdPHYJxBGeWaH2foBdg2
