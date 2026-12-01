# Patchgeist Admin Design System (Halloween)

Source of truth: `web/src/styles.css`, section 1 (`:root` tokens). Change a value there, then update this file.

## Principles

1. **Dark first.** Pages sit on midnight black, cards on violet-tinted surfaces.
2. **One signature gradient.** It marks the place the user acts or the place they are. Nothing else is gradient-filled.
3. **Ornament is quiet.** One web motif on cards, one flicker on the brand mark. No extra illustrations in working screens.
4. **Color carries meaning, not decoration.** Status colors are fixed (see Status chips).

## Color

| Token | Value | Role |
|---|---|---|
| `--ink-0` | `#07060d` | Page background |
| `--ink-1` | `#120c26` | Base surface (hero ring track, login base) |
| `--ink-2` | `#1b1436` | Raised surface (select menu) |
| `--ink-3` | `#0b0817` | Text on bright fills |
| `--violet-500` | `#8b5cf6` | Accent, secondary button border |
| `--violet-300` | `#c4b5fd` | Brand text start, link highlight |
| `--blue-700` / `--blue-500` | `#2563eb` / `#60a5fa` | Signature gradient start, table headers, links |
| `--amber-500` | `#facc15` | Focus ring, emphasis, progress, signature gradient end |
| `--amber-200` | `#fef08a` | Text on dark for highlighted values |
| `--ok` | `#86efac` | Done (semantic) |
| `--danger` | `#f87171` | Blocked and errors (semantic) |
| `--text` / `--text-2` / `--text-3` | `#f3f1ff` / `#a3a6c7` / `#5b5f82` | Primary, secondary, placeholder/disabled |

Semantic colors (green, red) stay outside the brand set on purpose. Status must stay readable for everyone, even when the brand palette is in use.

## Gradients (only two)

| Token | Used for |
|---|---|
| `--grad-signature` | Primary buttons (`button[type="submit"]`), active tab, active language segment |
| `--grad-brand-text` | Brand name, page titles (text only) |
| `--grad-stat-text` | Stat values (text only) |

Do not add a new gradient fill. Use a solid token or an existing gradient.

## Typography

| Level | Size | Weight | Where |
|---|---|---|---|
| Display | 2rem | 700 | Home hero title |
| Title | 1.25rem | 650 | `h2`, section titles |
| Subtitle | 1rem | 600 | `h3` |
| Body | 0.95rem | 400 | Tables, paragraphs |
| Label | 0.85rem | 400 | Form labels |
| Eyebrow | 0.72rem, uppercase, 0.14em tracking | 600 | Section kickers, table headers |

## Shape and depth

| Token | Value | Use |
|---|---|---|
| `--r-sm` | 10px | Buttons, inputs, inner boxes |
| `--r-md` | 14px | Cards (`main section`, `.stat`) |
| `--r-lg` | 20px | Login panel |
| `--shadow-1` | 0 8px 30px black 40% | Cards |
| `--shadow-2` | 0 10px 40px black 50% | Sticky header, login |
| `--glow-accent` | amber 18% glow | Focus-adjacent emphasis, progress ring |

## Controls

| Role | Selector | Appearance |
|---|---|---|
| Primary | `button[type="submit"]` | Signature gradient, dark text |
| Secondary | `button` (default) | Violet 12% fill, violet 40% border |
| Ghost | `button.link` | Blue text, amber on hover |
| Tab | `.tabs button` | Pill; active uses signature gradient |
| Segment | `.lang button` | Segmented; active uses signature gradient |

Hover on any button: amber border, amber focus halo, 1px lift. Focus-visible: 2px amber outline.

## Status chips

| Status | Color family | Meaning |
|---|---|---|
| open, approved | blue | Waiting to start, or accepted |
| in_progress | violet | Being worked on |
| review, pending | amber | Waiting on a person |
| done, executed, claimed | green | Finished |
| blocked | red | Cannot move |
| cancelled, rejected | slate, struck through | Closed without completion |

## Motion

Allowed decorative motion: brand flicker, active-tab drift, login drift, lifecycle flow, entry rise, progress grow.
All of it is disabled under `prefers-reduced-motion`. Do not add looping motion to data rows or tables.

## Ornament

Original SVG assets live in `web/src/assets/halloween/`. They are drawn for this project, not cut from third-party images.

| Asset | Placement | Rule |
|---|---|---|
| `web-corner.svg` | Top-right of every `main section` | Background only |
| `moon.svg` | Login panel, top-right | Login only |
| `bat.svg` | Login panel, top-left | Login only |
| `pumpkin.svg` | Brand mark in the top bar | One per page |
| `ghost.svg` | Empty states (`.empty`) | Above the message |

Rules:
- Ornaments are CSS pseudo-elements or backgrounds, so they never change layout or content.
- Section titles have a dashed amber underline.
- Do not add ornaments to tables, forms, or status areas. Do not cut art from stock or screenshot files. Stock art needs a license that covers this product, and a new asset needs a row in this table.

## Showcase layer (section 12 of styles.css)

The home hero, stat cards, login and top bar carry a stronger treatment: a violet and amber glow behind the hero, a 4px gradient bar on each stat card, a lift on hover, and a larger display size. It uses only existing tokens and gradients. No new gradient fills, no looping motion on data, and no change to class names or markup. Status colors are unchanged.

## Adding a new component

1. Use an existing card, control role and status color.
2. If none fits, add a token in `:root` first, then use it.
3. Keep class names stable. The TSX depends on them.
