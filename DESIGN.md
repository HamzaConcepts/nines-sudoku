# Nines design system

The rules every screen follows. Read this before building or changing UI, including the
rebuilt Chaos mode. Tokens live in `src/styles/tokens.css`; shared classes in
`src/styles/globals.css`.

## Personality

Nines is a puzzle printed on good paper, played with friends at the same table.

- **Calm board, lively edges.** The board is quiet ink and paper. Personality lives
  around it: the level names, the copy, the small reactions to what you do.
- **Tactile.** Buttons and keys feel like physical keys: they sit on a 2 px lip and press
  down when tapped. Nothing floats, glows or gradients.
- **Warm, plain words.** Short sentences, second person, no jargon. A little wit in names
  and empty states ("Done before the kettle boils"), never in errors or warnings.
- **Every effect earns its place.** Motion says that something happened (a digit landed,
  a row finished, a friend did something). No idle animation, no decoration.

## Colour

Each colour has one job. If a new feature needs a colour, reuse a job or add a token here
first.

| Token | Job | Never use it for |
| --- | --- | --- |
| `--ink` | Text, givens, the 3×3 box lines, toasts | |
| `--page` / `--paper` / `--surface` | Background / board and cards / quiet fills (pad keys, banners) | |
| `--brand` | The one action colour: primary buttons, selected segments, active tab, links that act | Decoration, headings, player identity |
| `--selected` (Nines yellow) | The selected cell | Anything else |
| `--peer` | Row, column and box of the selected cell | |
| `--same-digit` | Cells and notes with the active digit. Inside the selected cell's row, column and box the fill stays `--peer` and the digit sits on a small `--same-digit` tile instead | |
| `--you` | Your digits, your progress bar | |
| `--p2`…`--p5` | Other players: their digits in co-op, their bars, cursors, glows | Buttons, levels |
| `--error` | Mistakes, strikes, destructive actions, conflict marks | Notification counts |
| `--success` | Online, solved, correct | |
| `--lvl-*` | A small dot or left bar next to a level name | Button fills, card borders |
| `--badge-*` | Player badges only (letters are `--badge-ink`) | |
| `--track` | Empty part of a progress bar | |
| `--chaos-attack` (= `--error`) | Chaos attack cards (Ink, Frost, Fog), aim ring, incoming warning | Anything outside Chaos |
| `--chaos-boost` / `--chaos-boost-soft` | Chaos boost cards (Lantern, Spyglass), lit cells (ring, pale fill), gold charge segments. Gold, kept clearly apart from `--p2`…`--p5` | Selection (that is `--selected`); never a filled yellow cell |
| `--chaos-defence` (= `--ink-muted`) | Chaos Mirror card and the shield on an avatar | |
| `--chaos-ice` / `-line` / `-crack` | Frost on the number pad, its cracks and shards | |
| `--chaos-ink` | The Ink splat: near-black on light, pale on dark, so it always hides the digits | |

One primary (filled `--brand`) button per screen. Everything else is outlined or text.

## Logo

The Nines mark (two joined drops between a 1 and a 9, on a red-to-blue tile) is the only
place a gradient appears. The source is `branding/Logo.png`; every app icon in `public/`
is made from it (`icon-192`, `icon-512`, `icon-maskable-512` full-bleed for Android,
`apple-touch-icon` full-bleed for iOS, `favicon.ico`/`favicon-32`, and `badge-96`, a white
silhouette for notification badges). In the app it sits at 28 px beside the "Nines"
wordmark in the header and at 56 px on the welcome screen. Never recolour, crop or
animate it beyond the welcome pop.

## Type

- **Newsreader 600** (serif): page titles (32 px), section titles (22 px), results headlines.
- **Libre Franklin 400/500/600** (sans): everything else, including the board.
- Body 16/24. Helper text 14/20 in `--ink-muted`. Smallest text anywhere: 12 px.
- Numbers that change (clock, counts, scores) use `font-variant-numeric: tabular-nums`.
- Overlines (12 px uppercase, letter-spaced) are for the eyebrow above a page title and list
  section labels only. Labels on form controls are sentence case `.label`.
- Board digits: 58% of the cell (68% with Larger digits). Notes: 32% of the cell.

## Space, shape, size

- Spacing scale `--s1`…`--s7`: 4, 8, 12, 16, 24, 32, 48 px. Use only these.
- Corners: `--radius` 6 px for buttons, cards, keys; 999 px for chips and pills; the board is square-cornered.
- Touch targets: at least 44 px (`--touch` is 48 px on phones).
- Page content and the header share one max width (`--page-max`, 640 px for pages, 1000 px for game screens).

## Components

- **Button** `.btn` (outlined), `.btn-primary` (filled brand), `.btn-danger` (red outline,
  red text), `.btn-text` (no border). All press down 2 px on tap.
- **Confirmation sheet** `Sheet`: title, one sentence of consequence, then the *safe*
  action as primary and the destructive one as `.btn-danger` under it.
- **Segmented control** `.seg`: up to 4 options in one row. 5+ options: use `.choice-list`
  (one row per option with a title and a hint) instead of wrapping.
- **Switch** `.switch`: on/off settings. Checkboxes only for picking items from a list.
- **Toggle tool** (Notes): a push button. Off: raised on its 2 px lip with a hollow lamp. On:
  pressed in, `--brand-soft` fill, `--brand` border and text, lamp filled. `aria-pressed` carries the state.
- **Chip** `.chip`: status words. `.chip-online` green is for presence only.
- **Badge** `Badge`: a player's initial on their badge colour, letters in `--badge-ink`.
- **Toast**: ink background, below the header, one action at most plus a close.
- **Player strip**: one row per player. 1-3 players: name row + bar. 4-5 players, or 3+ on a
  phone with Interactive or Chaos: compact single-line rows. Chaos: the rival rail replaces it
  (see Chaos).
- **Icons**: 24 px, 1.5 px stroke, round caps (`src/components/Icons.tsx`). Draw a new icon in
  the same style; never use emoji as an icon (emoji are fine as reactions, which are messages).

## Motion

Durations: `--t-fast` 90 ms (press), `--t-med` 180 ms (state change), `--t-slow` 320 ms
(arrivals, reveals). Easing `--ease-out` for things arriving, `--ease-spring` for a small
overshoot on a pop. Everything stops under reduced motion (system setting or Settings).

| Moment | Motion |
| --- | --- |
| Button or key press | Moves down 2 px onto its lip, 90 ms |
| Digit placed | Pops from 70% to 100%, 180 ms spring |
| Mistake | Shake 160 ms, strike box flashes |
| Row, column or box finished | Yellow sweep across the unit, 240 ms |
| Puzzle solved | Digits ripple box by box, then the results panel rises in |
| Toast, sheet | Slides in 180 ms; leaves without animation |
| Switch | Knob slides 180 ms |
| Friend reaction | Pops above their name, fades after 3 s |

## Hover

Only on devices that hover (`@media (hover: hover)`), and only where it tells you
something can be clicked and is not obviously a button already: list rows that open
something, text buttons (underline), segmented options, pad keys and board cells on
desktop (a faint tint). No hover on primary buttons beyond a slight darken, no hover
scale, no hover shadows.

## Sound and haptics

Short synthesized tones (`src/game/sound.ts`), each mapped to one event. A new event gets
a new sound only if a player would act on hearing it. Haptics only for mistakes, the
final stretch, solving, and a Chaos attack landing on you (you must act on it).

## Building Chaos (or any new feature) on this system

Every new element ships fully designed: its icon (Icons.tsx style), its colours (from the
table above, or a new token added here first), every state (idle, available, active,
spent, disabled), its motion (from the Motion table) and its sound. If it is not in this
file, add it here in the same pull request.

## Phone layout (no page scrolling)

On phones (under 600 px) Nines behaves like an app, not a web page.

- The header and the bottom tabs stay fixed. Each screen fits between them; the page itself never scrolls.
- A screen that holds a list (Friends, the friend picker on Invite) gives that one list its own scroll area, `.fit` on the page and `.fit-scroll` on the list.
- Anything extra goes in a **Panel** (`src/components/Panel.tsx`): it slides in from the right and closes with a swipe right, a tap outside, Esc or the back arrow. Settings, Inbox and How to play are app-wide panels (`usePanel`); screens open their own for secondary content (match options on Invite, head to head on Profile).
- On wider screens the same content shows inline; use `.phone-only` and `.phone-hide` to switch.
- Game screens are full height already: board, then the race line, then tools and pad. New in-game info on phones goes in a Panel, never below the pad.

## Chaos

Versus with cards. Built to the rules above; this section is its spec. Code:
`src/components/chaos/`, `src/game/chaos.ts`, `src/game/chaosSound.ts`. The server owns every
card and effect (`pick_card`, `play_card`, `fight_effect`); the screen only animates what the
server said.

**Layout.** The rival rail replaces the player strip: one avatar per rival (badge colour,
progress ring in their `--pN`, strikes as small squares, card count as small brand tabs).
Under the rail: your own progress bar in your seat colour, with exact cells filled and left
(rivals' rings stay rounded to a tenth).
Under the board: the charge meter. Beside the tools: your hand of 2 cards.

**Charge meter.** 9 segments in a row, `--track` when empty, `--brand` when filled, the
segment from a streak or a finished unit in `--chaos-boost`. Correct digit +1 (segment pops
in, rising tick), every 3rd in a streak +1 more (gold), each finished row/column/box +2,
mistake −2 (segments crack and fall). Full: the meter flashes once and a draw opens.

**Draw.** Two face-down cards rise from the meter and flip (`--t-slow`). Pick one; the other
flips away. It flies into your hand. A full hand skips the draw and keeps the charge.

**Cards.** `--radius`, face tinted 10% of the family colour, 2 px border and lip in the family colour, 24 px icon
(1.5 stroke) over the name. States: idle (lip), available to play (lifts 8 px when selected),
spent (flies away), disabled (40% when you are frozen or done).

| Card | Family | Does | Lasts | Sound |
| --- | --- | --- | --- | --- |
| Ink | attack | Splat on the target's box with their last correct digit. 3 swipes wipe it | 12 s | splat / squeegee |
| Frost | attack | Ice over their pad; each tap chips 0.5 s off | 6 s | freeze / chip / shatter |
| Fog | attack | Hides their notes (digits stay) | 10 s | fog in / out |
| Lantern | boost | Tap a digit: every cell in your box where it can still go lights up | 8 s | strike |
| Spyglass | boost | Shows every rival's cells left; they see a glint and are told | 6 s | lens |
| Mirror | defence | Bounces the next Ink or Frost back; also turns around one already in the air | 45 s | mirror up / ting |

**Playing an attack.** Tap the card, then a rival (dashed `--chaos-attack` ring on each;
with one rival left it goes straight there). A round token in the family colour, with a
2 px paper border and no shadow, arcs from you to them. The target hears the warning and
sees the token fall from the attacker for 1.5 s, so they always know who and what before it
lands. Fog cannot be mirrored.

**Motion.** Flights use `fly()` (arc, ease-out). Effect arrivals use `--t-slow`. Pops use
`--ease-spring`. Under reduced motion tokens jump and effects appear in place.

**Words.** Every effect is also announced in the note line and to screen readers
("Sara froze your pad. Tap the ice to chip it.").
