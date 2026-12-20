# NoteHaven UI rules

These rules make every page in NoteHaven look and behave like one professional app. They extend
the Aurora tokens in `src/index.css` and the themes in `src/lib/themes.ts`, and they don't start a
second design system. The Figma "System" page in the file named in `FIGMA.md` shows the same parts.
When a screen and this file disagree, the screen is wrong. The exception is a decision recorded in
CLAUDE.md under "By design".

**In short:** one accent, one primary action per screen, quiet surfaces, real hierarchy, and nothing
that moves unless it explains something.

## 1. Devices and breakpoints

He uses NoteHaven on laptops (1280, 1440 and 1920 wide), an iPhone 13 Pro Max (428 × 926) and an
iPad 10th gen (820 × 1180 portrait, 1180 × 820 landscape). Check every screen at 1440, 820 and 428
before calling it done. Check 1180 and 1920 when the layout changes.

| Width | Tailwind | What changes |
|---|---|---|
| < 640 | base | **Phone.** One column. Mobile header: menu, title, at most one action. Toolbars wrap: search gets its own row and filters scroll sideways. Dialogs open as bottom sheets. |
| ≥ 640 | `sm:` | Larger phone or narrow window. Two-column card grids are allowed. Dialogs are centred. |
| ≥ 768 | `md:` | **iPad portrait (820).** List ↔ detail screens (Notes, Snippets, Vault preview) show both panes. The sidebar is still a drawer. |
| ≥ 1024 | `lg:` | **iPad landscape (1180) and laptops.** The sidebar stays open and the desktop page header appears, with its actions. |
| ≥ 1280 | `xl:` | Page padding grows to `space-6` (32 px). Card grids can add a column. |
| ≥ 1536 | `2xl:` | **1920 laptop.** Text columns stay at most 72 ch wide (`max-w-prose`-like). Grids may widen, but a form or a reading pane never runs across the whole screen. |

Touch targets are at least 40 × 40 px with a mouse and **44 × 44 px on any touch screen** (phone and
iPad: the `touch:` variant, `@media (pointer: coarse)`). The primitives (Button sizes, tabs, filter
pills) already do this. Inputs use a 16 px font below `sm` so iOS doesn't zoom in.
`touch:` beats `sm:` / `md:` / `lg:` whatever the order (the variant is `html &` inside the media
query, one step more specific), so `md:h-[32px] touch:h-[44px]` is 44 on an iPad. Prefer
`touch:min-h-[44px]` for a control that is sometimes taller than 44.

**Sizes in px, not rem.** His Text size setting changes the root font size (Small = 14 px), and a rem
height shrinks with it: `h-10` became 35 px. Control heights and widths use px (`h-[40px]`,
`touch:min-h-[44px]`). Small text never computes under 12 px real: `text-xs` is `max(0.75rem, 12px)`,
and nothing uses `text-[10px]` / `text-[11px]`.

## 2. Spacing, type, radius and elevation (existing tokens; never use other values)

- **Spacing:** `--space-1..8` = 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64. In Tailwind that means only the
  steps `1 2 3 4 6 8 12 16` (`gap-2`, `p-4`, `mt-6`…). Never use `2.5`, `3.5`, `5` or `7`, or arbitrary
  `[13px]`.
  - Page padding: `p-4 sm:p-6 xl:p-8`.
  - Gap between page sections: `space-y-6`.
  - Card padding: `p-4` on a phone, `md:p-6` from the iPad up.
  - Gap between controls in a row: `gap-2`.
  - Gap between a form label and its field: `space-y-2`. Gap between fields: `space-y-4`.
- **Type** (Inter; the classes are in `index.css`):

  | Class | Size and weight | Use |
  |---|---|---|
  | `text-h1` | 24 / 700 | Page title. Exactly one per page. |
  | `text-h2` | 18 / 650 | A section title, or a dialog title. |
  | (default) | 14 / 400 | Body text and table cells. |
  | `text-label` | 13 / 500 | Form labels and button text in dense toolbars. |
  | `text-caption` | 12 / 500 | Meta text: dates, counts, helper text. |

  `text-display` (32 / 800) is kept for **one** hero number in the app: Money in hand. Labels are
  sentence case, never ALL CAPS with tracking. Numbers use `tabular-nums`.
  **No arbitrary text sizes** (`text-[10px]`, `text-[13px]`): use the classes above or Tailwind's
  `text-xs` / `text-sm` / `text-base` / `text-lg`. Nothing in the UI is smaller than 12 px.
- **Radius:**

  | Token | Size | Used on |
  |---|---|---|
  | `--radius-sm` | 9 | Buttons, inputs, chips |
  | `--radius-md` | 14 | Cards, list rows |
  | `--radius-lg` | 18 | Sheets |
  | `--radius-xl` | 24 | Dialogs |

  Don't mix radii inside one container.
- **Elevation:** three levels only.

  | Level | Looks like | Used on |
  |---|---|---|
  | Resting | Border only (`border-border`) and no shadow | Cards and panels |
  | `--shadow-2` | Shadow | Menus, popovers, the ⌘K palette |
  | `--shadow-3` | Shadow | Dialogs and sheets |

  Never put a card inside a card. Use a divider or a `bg-secondary` well instead.

## 3. Colour and effects (toned down)

- **One accent:** `--primary`. It marks the single primary action, the current selection (nav item,
  active tab, selected row) and focus. Nothing else.
- `--accent-2` (cyan) is for data only: progress fills and chart series. It isn't used for decoration.
- **Semantic colours only for meaning:**

  | Colour | Meaning |
  |---|---|
  | `success` | Done, or income |
  | `warning` | Due soon, or needs attention |
  | `destructive` | Errors, deleting, money going out, a negative balance |

  A positive amount is plain `text-foreground`, never the accent or the gradient.
- **Gradient:** `bg-gradient-brand` is allowed in three places only: the NoteHaven mark, the Media
  door's hero (the one marquee surface), and progress fills. **`gradient-text` is retired from
  titles and numbers.** Page titles are plain `text-foreground`.
- **Glow:** not on buttons, cards or icons at rest. A focus ring (`ring-2 ring-ring`) is the only
  glow-like effect.
- **Glass** (`.glass`, `backdrop-blur`) is only for chrome that floats over scrolling content: the
  sticky mobile header and the ⌘K overlay. Cards are solid `bg-card`.
- **No raw colours.** Never use `#hex`, `rgb()`, `text-white`, `bg-black/…` or Tailwind palette
  colours (`text-red-500`). Scrims use one token: `bg-background/70` with a backdrop blur.
  - Exceptions: user-picked colours (tags, folders, note colours), which are data.
  - Calendar event types map to semantic tokens, not hex.
- **Emoji are content, not chrome.** No emoji in toasts, empty states, buttons or type icons.

## 4. Buttons (`components/ui/button.tsx`)

| Role | Variant | Rule |
|---|---|---|
| Primary | `default` | **Exactly one per screen** (per page, per dialog). Solid `--primary` with no glow. The verb says what happens: "Add entry", "Save", "Upload". |
| Secondary | `outline` | Other real actions: Export, Accounts, New folder. At most **two** visible in a header. The rest go in ⋯. |
| Ghost | `ghost` | Toolbar toggles, Cancel, "View all", icon buttons inside rows. |
| Destructive | `destructive` | Only inside a confirm dialog, as its primary. A row's Delete is a ghost item in its ⋯ menu, shown in destructive text. |
| Link | `link` | Inline text links only. |

- `variant="gradient"` is retired: it becomes an alias of `default`. `secondary` is folded into
  `outline`.
- **Sizes:**
  - `default` (40) for page and dialog actions.
  - `sm` (32) only in dense desktop toolbars and table rows. It grows to 40 below `md`.
  - Icon-only buttons are `icon` (40), always with an `aria-label`.
  - On a touch screen every size is at least 44 × 44 (`touch:min-h-[44px]`), except `link`.
- **Busy state:** while saving, the button is `disabled`, its label becomes "Saving…" and a second
  press does nothing.
- **Disabled:** a filled button (`default`, `destructive`) turns to the muted fill and muted label,
  never a see-through accent. Outline and ghost buttons fade.
- **Icon with a label:** the icon goes first, at 16 px. A label never ends in "→".
- **Every icon-only button has an `aria-label`** naming the action and its object ("More actions for
  Tax filing"). A `title` tooltip is not a name: it never shows on a phone.

## 5. Page header (`PageShell`)

```
Desktop (lg+)  [Title · one-line subtitle]  ……  [ghost toggles] [secondary ≤2] [PRIMARY] [⋯]
Phone          [☰]   Title   [primary as an icon, or ⋯]
```

- **Title:** the page's name, `text-h1`, plain foreground. No icon chip and no gradient. The
  sidebar already shows the page icon.
- **Subtitle:** at most one line saying what is here, in plain words ("Commands, keys and text you
  copy"). Leave it out rather than fill it.
- **Actions run left to right:** view toggles, then secondary actions, then the **primary**, then ⋯
  overflow (always last). Search and filters are not header actions; they belong in the toolbar
  (§8).
- **Phone header:** one primary action as a 44 px icon button (`+`), or ⋯ when there is no primary.
  Never more than two controls on the right.

## 6. Dialogs, sheets and confirms

- **Dialog** (`ui/dialog`): used for a short, focused task such as add or edit.
  - Title (`text-h2`, verb + noun, sentence case: "Add entry"), then an optional one-line
    description, then the body, then the footer.
  - **Footer:** Cancel (`ghost`), then the primary (`default`) on the right. On a phone the footer
    stacks full width with the primary on top (`DialogFooter` already does this). `DialogFooter` is
    sticky: in a form taller than the screen it stays at the dialog's bottom edge on an opaque band,
    so Save is never below the fold. Put the actions in it, not in a plain div at the end.
  - Never use a full-width lone submit button with no Cancel.
  - Enter submits and Esc cancels. Autofocus the first field.
  - Opened from a ⋯ menu item: `ui/dropdown-menu` hands focus to the new dialog's first field
    when the menu closes (the closing menu used to keep it, and typing went nowhere). Give the item
    `opensDialog` to open the dialog only after the menu has closed, which also returns focus to ⋯
    when the dialog closes; Vault does this.
- **Sheet** (`ui/sheet`): used for reading or inspecting a record beside the list (a detail or
  inspector panel). Right side on `lg+`, bottom sheet on a phone.
- **Confirm** (`ConfirmDialog`): used for anything destructive or hard to undo.
  - The title says what goes, e.g. "Delete “Tax filing”?".
  - The body gives the consequence in one line.
  - The primary is `destructive` with the verb ("Delete note"). Focus starts on Cancel.
  - The record's name goes through `quoted()` (`components/confirm-copy.ts`). The cancel button
    always says "Cancel", never "Keep it".
  - **Prefer Undo over confirm** for single, reversible actions: delete with an Undo toast, untick,
    archive.
  - Confirms that stay: deleting a Vault folder (everything inside goes), and removing a Ledger
    account (its entries are moved to another account), and merging one tag into another
    (Tags → ⋯ → Merge into…). A merge can't be undone in one tap, so the confirm leads with the
    counts: "Move 12 notes and 3 tasks to “work” and delete “wrok”?". Rename and Delete-unused
    keep their Undo toasts.
- `window.confirm` and `alert` are never used.

## 7. Forms

- The label goes above the field (`text-label`). Mark only the optional fields "(optional)", never
  the required ones with `*`.
- **Every field has a label:** `ui/Label htmlFor` paired with `ui/Input`, `Select` or `Textarea`. A
  placeholder is not a label. A search box with no visible label gets an `aria-label`.
- Helper text sits under the field (`text-caption text-muted-foreground`). An error replaces it, in
  `text-destructive`, saying what to fix ("Enter an amount above 0").
- **Controls:**

  | For | Use |
  |---|---|
  | Dates | `ui/DatePicker`, never a native `type=date` |
  | Money | `formatCurrency` / `currencySymbol` from Settings → Region, never a hard-coded `₹` |
  | Choices with ≤ 4 options | A segmented control |
  | Choices with more options | A `Select` |

- Validate on submit and on blur, never on every keystroke. Keep what he typed when a save fails.
- **Links:** a URL field adds `https://` when he leaves the scheme off.

## 8. Toolbar and filters (one pattern for every list page)

```
[🔍 Search…………………… flex-1, min 240]  [filter pills / segmented]  [Sort ▾]  [▦ ☰ view]
Phone:  row 1 = search (full width) · row 2 = pills scrolling sideways · sort and view in ⋯
```

- Search always comes first. Its placeholder names what it searches ("Search commands and
  projects").
- **Toggles say when they're on:** view switches use `Tabs` or one segmented control, and filter
  chips carry `aria-pressed`. Colour alone never shows state.
- **Pills:** use the active pill (`bg-primary/15 text-primary border-primary/30`) and the inactive
  pill (`text-muted-foreground`, hover `bg-secondary`). A count sits in the pill as `tabular-nums`
  caption text.
- **Filtering to nothing** shows "No <things> match" with **Clear filters**, and that button clears
  search, pills and tags together.
- The view (grid or list), the sort and the open tab persist per page in localStorage. Wrap every
  access in try/catch.

## 9. Loading, empty and error states

- **First load:** skeletons (`Skeleton`, `.loading-shimmer`) in the page's real shape: rows for
  lists, tiles for grids.
- **Refreshes after a save never show skeletons.** Patch the data in place, or refetch quietly.
- **Route fallback:** a thin progress bar or an empty frame, never a full-screen logo.
- **Empty** (`ui/empty-state`):
  - A muted 24 px icon on a plain `bg-secondary` circle, with no glow and no float.
  - One sentence saying what goes here, and one `default` action: "No commands yet" + **Add
    command**.
  - Don't promise a feature that doesn't exist.
- **Error:** an inline panel in place of the content: what failed, plus **Retry**. A toast alone is
  not an error state for a page that failed to load.
- **Toasts** (`useToast`, the only system):
  - Use them for results he can't otherwise see.
  - Successful saves that are visible on screen don't toast. Destructive or reversible actions get
    "Deleted" + **Undo**.
  - **Wording:** the verb in past tense ("Command copied"). No "successfully", no "Great job!", no
    emoji. An error toast says what failed and what to do.

## 10. Lists, cards and rows

- **Lists are rows first.** Dense one-line rows with the key text left, meta right and actions in a
  ⋯ menu. Use a card grid only when there is a picture: recipes, bucket list, Vault images, Media
  posters.
- **Interaction:**
  - Clicking a row opens it. Its primary quick action (Copy, tick) is a visible button, never
    hover-only.
  - Hover is `bg-secondary/60` or `border-border-strong`. There's no lift, no scale and no shadow
    change.
  - **Rows and cards that open something are `<button>` or `<a>` elements** (keyboard reachable,
    Enter opens), not clickable `<div>`s.
- **Selection:** a 2 px `--primary` bar or a `bg-primary/10` fill, one or the other app-wide. Use the
  fill.
- **Row actions:** tap the row to open it. Everything else goes in one ⋯ `DropdownMenu` (40 px
  trigger, `aria-label` "More actions for <name>") with Delete last, in destructive text. No icon
  strips that appear on hover: they're invisible on a phone, yet still focusable.

## 11. Icons

- **Library:** lucide only.

  | Size | Where |
  |---|---|
  | 16 | In buttons, inputs and rows |
  | 20 | In the sidebar and the mobile header |
  | 14 | In dense meta (dates, counts) |
  | 24 | In empty states only |

- **Colour:** icons are `text-muted-foreground` by default. An icon in `--primary` means "selected"
  or "primary".
- **Sparkles is retired**, because NoteHaven has no AI features. Don't use flag emoji or zodiac
  emoji as icons.

## 12. Feel and motion

What a tap feels like matters more than any single screen. These numbers are the budget; every lane
uses them, and `--dur-*` in `index.css` already holds them.

- **Press lands in one frame.** Every pressable thing (Button, icon button, row, chip, tab, menu item,
  link) shows its pressed state the instant a finger or click goes down, with no transition on the
  way in:
  - A global `:active` rule in `index.css` lays a `foreground / 8%` tint over any button, link,
    `role=button|tab|menuitem|option|switch`. Don't remove it with `bg-none`, and don't add another
    pressed colour on top.
  - `<Button>` also scales to 0.97, using `active:duration-0` (it eases back over 100 ms on release).
  - Custom pressables should be a real `<button>` or `<a>` (§10), and they get the tint for free.
- **Touch:** `html` has `touch-action: manipulation` (no double-tap zoom, no tap delay) and
  `-webkit-tap-highlight-color: transparent` (our tint replaces the grey iOS flash).
- **Durations** (easing is always `--ease-out`; no spring or overshoot on chrome):

  | What | Open | Close | Token |
  |---|---|---|---|
  | Press, hover, toggles | instant in, 100 ms out | — | `--dur-fast` (100 ms) |
  | Menus, popovers, selects, tooltips, ⌘K | 150 ms | 150 ms | `--dur-base` (150 ms), the default for `animate-in` / `animate-out` |
  | Dialogs, sheets, confirms | 200 ms | 150 ms | `data-[state=open]:duration-slow data-[state=closed]:duration-base` (already in `ui/dialog`, `ui/sheet`, `ui/alert-dialog`) |
  | Route change | 150 ms opacity only | — | `.animate-route` in `App.tsx`, no translate or scale |

  Never write `duration-300`, `duration-500` or `transition-all` on chrome; use the tokens.
  `tailwindcss-animate` is loaded with a static import in `tailwind.config.ts` (the old
  `import(...)` handed Tailwind a Promise, so no enter/exit animation ran at all until 2026-12-19).
- **Nothing waits.** The next screen never waits for an exit animation. Navigation runs in a React
  transition, so the sidebar item lights the moment it is tapped (`pendingHref` in `AppSidebar`), and
  it starts loading the page on finger-down (`prefetchRoute` on `pointerdown`).
- **Route change:** one fade, owned by the route wrapper in `App.tsx`. `PageShell` and pages add
  no entrance of their own (pages used to fade in twice on every switch). View transitions
  (`viewTransition` on links) need a data router; the app uses `<BrowserRouter>`, so they are not used.
- **No stagger** on lists that load on open (`Stagger` / `StaggerItem` now fade the list in as one).
  Where a stagger is kept on purpose (the Dashboard's first paint), the **whole sequence is capped at
  300 ms**, however many items there are: 30 prompts used to take about 1.9 s to appear.
- **Tab panels** fade in (`animate-fade`); they don't scale.
- **Motion answers an action:** a row slides into the detail pane, a ticked task settles into
  Completed. Nothing floats, pulses or glows at rest.
- `prefers-reduced-motion` and the in-app "Reduce motion" setting turn all of it off.

## 13. Words

Words are sentence case and name what he does ("Copy", "Add command", "Upload files"), never what
the system does. Keep the same verb from the button to the toast. There's no marketing copy inside
the app: no "sanctuary", no "your digital…", no "dreams". Subtitles are optional and never filler.

## 14. Done means

Before any UI change ships:

1. Screenshot it at **1440, 820 and 428** and look at the screenshots. Also check 1180 and 1920 when
   the layout changed.
2. Find exactly one primary per screen, header actions in the §5 order, and no raw colours.
3. Run impeccable's detector on the changed files (`impeccable detect --json --changed`) and fix the
   real findings.
4. Make sure keyboard focus is visible on every control, and that icon-only buttons have
   `aria-label`s.
