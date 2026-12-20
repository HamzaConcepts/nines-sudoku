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
| `--selected` (Nines yellow) | The selected cell. Also the logo's centre cell | Anything else |
| `--peer` | Row, column and box of the selected cell | |
| `--same-digit` | Cells and notes with the active digit | |
| `--you` | Your digits, your progress bar | |
| `--p2`…`--p5` | Other players: their digits in co-op, their bars, cursors, glows | Buttons, levels |
| `--error` | Mistakes, strikes, destructive actions, conflict marks | Notification counts |
| `--success` | Online, solved, correct | |
| `--lvl-*` | A small dot or left bar next to a level name | Button fills, card borders |
| `--badge-*` | Player badges only (letters are `--badge-ink`) | |
| `--track` | Empty part of a progress bar | |

One primary (filled `--brand`) button per screen. Everything else is outlined or text.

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
- **Chip** `.chip`: status words. `.chip-online` green is for presence only.
- **Badge** `Badge`: a player's initial on their badge colour, letters in `--badge-ink`.
- **Toast**: ink background, below the header, one action at most plus a close.
- **Player strip**: one row per player. 1-3 players: name row + bar. 4-5 players, or 3+ on a
  phone with Interactive or Chaos: compact single-line rows.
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
final stretch and solving.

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
