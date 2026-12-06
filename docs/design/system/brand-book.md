# Tenggo

Tenggo is a private work diary for the last five minutes of the workday: what you did, the software you used, and the instructions you were given. Entries are end-to-end encrypted and live on your own iPhone and browser, never on a work laptop.

## The name

Tenggo comes from the Indonesian office phrase *pulang teng-go*: leaving the moment the clock strikes. *Teng* is the bell, *go* is gone. The app is the ritual for that moment: log the day, then go home.

- **Write it:** Tenggo. One word, capital T only. Never TENGGO, TengGo, Teng-Go or Teng Go. Lowercase `tenggo` only in URLs, handles and code.
- **Say it:** TENG-go. The *ng* as in "sing", a hard *g*.
- **The idiom** may appear in copy as *teng-go*, lowercase and hyphenated. The product is always Tenggo.

## Taglines

Use one line per surface and never stack two. Indonesian and English lines stand on their own; don't place a line next to its own translation.

| Line | Language | Where it goes |
| --- | --- | --- |
| **Log the day. Then go home.** | English | Primary. App Store promo text, website hero, cover, launch posts |
| **Catat dulu, baru pulang.** | Indonesian | Primary for Indonesian audiences. Social posts, stickers, merch |
| Your private work diary | English | App Store subtitle (23 of 30 characters) |
| Your workday, on your record. | English | Positioning line under the hero; the "instructions" feature |
| Only you can read it. Not even us. | English | Encryption explainer, onboarding, privacy page |
| Pulang tenang, catatan aman. | Indonesian | Privacy-led posts: "go home at ease, your notes are safe" |
| Tutup hari, bukan cuma laptop. | Indonesian | Reminder feature posts: "close the day, not just the laptop" |
| Yang disuruh, yang dikerjakan, tercatat. | Indonesian | Instructions feature: "what you were told and what you did, on record" |

**Never claim** "100% secure", "unhackable" or "military-grade". Say what the encryption does and what it can't do.

## Voice and tone

Tenggo sounds like the colleague who leaves on time: brief, warm, a little dry, and never preachy.

- **Plain and specific.** Say exactly what happens and where.
- **Honest about security.** Name the limits as clearly as the protections.
- **No guilt.** A missed day is a fact, not a failure. No streaks, no scolding.
- **Calm under pressure.** Errors explain the next step, not the fault.

| Do | Don't |
| --- | --- |
| It's removed from this iPhone, your Mac browser and the server. | Your data will be permanently erased from all systems! |
| Losing both means nobody can open your entries, including us. | Your data is 100% safe with us. |
| Missed workday | You broke your streak |
| That passphrase doesn't match. 2 more tries before a 1-minute wait. | Invalid credentials. |
| Five minutes, three questions. Write it before you leave. | Don't forget to journal today! 📝 |

**Mechanics**

- **Language:** the app UI is English. Indonesian appears in marketing, the name and the idiom.
- **Case:** sentences and labels in sentence case. Buttons, menu items and tab names in Title Case: *Save Entry*, *Write Today's Log*, *Remove Device*.
- **Dates and time:** *Tuesday, 1 December*; *30 Nov* when short; 24-hour time, *17:30*.
- **Numbers:** numerals always (*3 instructions*, *5 minutes*).
- **Punctuation:** no exclamation marks, no em dashes, no emoji.
- **Security words:** *passphrase* (never password), *recovery key*, *passkey*, *device*, *approve*.

## Visual foundations

**Dark first.** Tenggo is used at the end of the day, often in dim light, so `bg` is true black in the primary theme. Light theme follows iOS grouped backgrounds.

**Colour.** One orange carries the brand.

- `accent` fills the single primary action on a screen, selected chips, logged-day dots and progress. One accent-filled button per screen.
- Orange as text or a link always uses `accent-ink`. In light theme it is a darker orange, because `accent` on `bg` fails contrast there.
- Text on an orange fill is `on-accent` (black) in both themes.
- `success` is for switches and done marks; `danger` for destructive actions; `danger-ink` for error text and error rings.
- Everything else is neutral: `surface` cards on `bg`, `fill` for fields and chips, `ink` and `ink-muted` for text.

**Type.** The system font on Apple devices (SF Pro), Inter everywhere else, through the `sans` family. Titles are bold and short; body is 17px. `mono` is only for recovery keys and approval codes, never for decoration.

**Shape.** Cards and grouped lists use `radius-xl` (22px): the signature Tenggo shape. Buttons, chips and segmented controls are pills (`radius-pill`). Rows are separated by 0.5px `separator` hairlines inset 16px from the left, like iOS inset grouped lists.

**Glass.** On iPhone, controls that float over content (the tab bar, round toolbar buttons) use `glass` with a 20px backdrop blur and a 0.5px `glass-edge`. Cards and the web app never use glass.

**Spacing.** iPhone screens keep a 16px margin (`space-4`) and 20px between sections (`space-5`). Web pages use 32px and 40px page padding (`space-8`, `space-10`) and 24px between sections (`space-6`).

**Accessibility.** Touch targets are at least 44 × 44px. Every text pair in both themes meets 4.5:1; `ink-faint` is never used for text.

## Logo

The logo is **T. with a setting sun**: the T of Tenggo, and a full stop that is a sun going down on the baseline. Leaving on time, at the end of the day. In the wordmark the same sun is the final *o* of *go*.

- **Mark**: a round-capped T in `ink` with the sun to its lower right. The sun is a circle cut flat at the baseline, filled with a top-to-bottom gradient from `sun-top` to `sun-bottom`.
- **Wordmark**: "Tengg" in Manrope ExtraBold (800), tracking -0.03em, converted to outlines, followed by the sun as the *o*. Always use the files in Logos. Never retype the name in a font.
- **Lockup**: mark, then wordmark on the same baseline. The T of the mark is 1.2 × the cap height of the wordmark.

**Sizes.** The sun loses detail as it shrinks, the shape never changes:

| Shown at | Sun | Files |
|---|---|---|
| 60px and up | two cuts | `tenggo-mark-*`, `tenggo-lockup-*`, `tenggo-wordmark-*` |
| 40–59px | one bold cut | `tenggo-mark-40-on-dark.svg`, `tenggo-lockup-small-*` |
| under 40px | solid, no cuts | `tenggo-mark-29-on-dark.svg` |

**App icon.** Dark is the default: white T on `#000000`. The light icon is a black T on `#FFFFFF`. The mark fills about 68% of the tile. Don't add glows, shadows, borders or a second colour.

**The sliced sun.** The big cut sun (`tenggo-sun-graphic.svg`) is the brand's one supporting graphic. Use it large and cropped by the bottom edge of a card or screen, for moments that close something: Day closed, a finished week, onboarding's last step, marketing. One per screen at most, and never next to the full logo.

**Don't** recolour the sun in `accent`, rotate or stretch the mark, put the sun on an orange background, set the wordmark in another font, or use the sliced sun as an icon.

## Iconography

- Stroke icons on a 24px grid, 1.8–2px strokes, round caps and joins, coloured with the text they sit beside.
- Core set: notebook (the Today tab; the app itself is the Tenggo mark, see Logo), calendar (History), sliders (Settings), lock, shield (encryption), key (passkey), clock (reminders), Face ID frame.
- Filled shapes only for check marks inside done badges.
- No emoji, no illustrations of people, no stock photos.

## Privacy lines to reuse

These sentences already appear in the product. Reuse them word for word so the promise stays consistent.

- Encrypted on this device before it syncs.
- The server stores ciphertext it can't read.
- Work laptops are often monitored by IT. Don't unlock Tenggo there.
- Exports are decrypted, readable files. Keep them somewhere private, not on a work drive.
