# Tenggo handoff docs

Copy this folder and `CLAUDE.md` into the root of the new repo, then add one file yourself:

1. **`docs/spec.md`**: open the architecture spec doc, choose Export, then Markdown, and save it here as `spec.md`. It's the one file not included, so you always hand over the latest version.

Then open the repo in Claude Code and start with: "Read CLAUDE.md, then start milestone 1."

| Path | Contents |
| --- | --- |
| `../CLAUDE.md` | Instructions Claude Code reads every session |
| `spec.md` | Architecture spec (you add it, see above) |
| `crypto/` | Crypto spec v1, test vectors, the script that generated them |
| `screens.md` | Screen inventory: routes, data, API calls, states |
| `acceptance.md` | Definition of done per milestone |
| `strings/en.json` | All UI copy (498 keys) |
| `design/screens/` | 85 design files, dark and light |
| `design/system/` | Brand book and tokens |
| `assets/app-icon/` | 1024 px icons: default, dark (transparent), tinted (grayscale), light alternate; SVG layers for Icon Composer |
| `assets/logo/` | Logo, wordmark and lockup SVGs, sun graphic |
| `assets/web/` | favicon.svg, favicon-32.png, apple-touch-icon.png, icon-512.png |
| `assets/fonts/` | Manrope ExtraBold (brand only) with its OFL license |
| `accounts-and-secrets.md` | What you create and pay for, and every secret's name |
| `../packages/ui-tokens/` | Tokens as TypeScript, ready to use |

About the app icons: Apple's rules for the dark and tinted variants change between iOS versions. The dark icon here has a transparent background and the tinted one is grayscale on black. Check the current Xcode or Icon Composer requirements when wiring them in; the layers make it easy to rebuild either.
