# NoteHaven — frontend map

How the React app is put together: providers, routes, what each page talks to, the `lib/*` data layer,
components, theming and preferences, storage keys, and the build. Conventions and gotchas are in
`CLAUDE.md`; the database side is in `context/backend.md`.

## Providers (`src/App.tsx`, outer → inner)

```
QueryClientProvider        staleTime 5 min · gcTime 30 min · no refetch on focus · retry 1
 └ AuthProvider            hooks/useAuth.tsx
    └ PreferencesProvider  hooks/usePreferences.tsx (lib/preferences.ts)
       └ SidebarProvider   contexts/SidebarContext.tsx
          └ TooltipProvider (delay 200 ms)
             └ AppShell
                └ MotionConfig (reducedMotion from prefs)
                   ├ Toaster                 shadcn toast (the only toast system)
                   ├ AuroraBackdrop          only while prefs.backgroundEffects is on
                   └ BrowserRouter
                      ├ CommandPalette       ⌘K, mounted on every route
                      └ AppInner → <div key={pathname} class="animate-route"> → Suspense(RouteFallback) → Routes
```

- `AppShell` exists so it can read preferences (motion, backdrop) from inside `PreferencesProvider`.
- `AppInner` applies the theme on mount — resolve mode (`getStoredMode` → `resolveMode`), toggle `.dark`,
  `applyTheme(getCurrentTheme(), mode)`, then `applyPreferencesToDOM(getCachedPrefs())` — and follows the
  OS colour scheme while mode is `system`. Keying the wrapper on the pathname remounts and fades every route.
- `Index`, `Login`, `SignUp`, `CheckEmail`, `ResetPassword` and `NotFound` load eagerly; every other page
  (including the public `SharedNote`) is `React.lazy`.
- **App updates** (`lib/app-update.ts`, started once in `main.tsx`): the app registers the service worker
  itself (`injectRegister: false`) and checks for a new version on every route change (`AppInner`), when
  the tab comes back to the foreground, and every 30 min. When a new version takes over it reloads,
  unless something holds the reload (`holdReload(key, on)`: unsaved Media edits, an import Approve, a link
  Approve, a Wrong-covers fix); then it waits for the next route change with nothing held. After an
  automatic reload the app toasts "Updated to the latest version" once. Anything new that mustn't be cut
  off by a reload should call `holdReload`.
- There is no app-wide media sweep any more (`RefreshActivityContext` and Refresh Library were removed
  in U4). Media's background work (the library update pass and "Link your library") lives in
  lazy-loaded singletons that coordinate through a Web Lock, not a provider.

## Routes

Shell: **PS** = renders through `PageShell`; **B** = bespoke full-height layout (own `AppSidebar` +
`lg:hidden` hamburger); **—** = standalone screen. Every page marked 🔒 is wrapped in `<ProtectedRoute>`,
which shows a pulse card while auth loads, then redirects to `/login` when there's no user.

| Path | Page | | Shell | `lib/*` (page + its components) | Supabase (direct + via lib) |
|---|---|---|---|---|---|
| `/` | `Index` | | — | — | none; redirects to `/login` |
| `/login` | `Login` | | — | preferences | `signInWithPassword`; a signed-in user goes to `prefs.defaultLanding` |
| `/signup` | `SignUp` | | — | — | `auth.signUp` |
| `/check-email` | `CheckEmail` | | — | — | `auth.getUser` |
| `/reset-password` | `ResetPassword` | | — | — | `resetPasswordForEmail`, then `updateUser({password})` on `PASSWORD_RECOVERY` |
| `/notes/share/:shareId` | `SharedNote` | | — | utils | RPCs `get_shared_note`, `update_shared_note` only |
| `/dashboard` | `Dashboard` | 🔒 | PS | dashboard, tags, subscriptions, ledger | inline `tasks`, `notes`, `media_tracker`, `prompts`, `countdowns`, `birthdays`; `user_preferences`; RPCs `get_upcoming_renewals`, `get_monthly_ledger_summary` |
| `/library` (alias `/prompts`) | `Library` | 🔒 | PS | tags, codeSnippets, commands | `prompts`, `prompt_tags` inline; `code_snippets`, `snippet_folders`, `commands`, tag junctions |
| `/media` | `MediaNext` (wall) · `/media/classic` → redirect | 🔒 | B | edge-function, media-sources, media-link, media-progress-write, media-bulk, media-resolve, media-update, media-cover, media-wall, link-suspect, query-persist, tachimanga/*, cover-medium, tags (+ `hooks/media/*`) |
| `/tasks` | `Tasks` | 🔒 | PS | tags, date-utils | `tasks`, `task_tags` inline |
| `/notes` | `Notes` | 🔒 | B | tags | `notes`, `note_tags`, `shared_notes` inline; realtime on `notes` |
| `/calendar` | `Calendar` | 🔒 | B | calendar, date-utils (`hooks/useCalendar`) | RPC `get_calendar_events`; quick-add inserts `tasks` / `birthdays` / `countdowns` |
| `/work` | `Work` | 🔒 | PS | work, tags | `work_projects`, `work_project_tags` |
| `/ledger` | `MoneyLedger` | 🔒 | PS | ledger, accounts, category-init, subscriptions | `ledger_entries`, `ledger_accounts`, `ledger_categories`, `subscriptions` |
| `/subscriptions` | `Subscriptions` | 🔒 | PS | subscriptions, category-init, ledger | `subscriptions`, `subscription_categories` |
| `/wishlist` | `Wishlist` | 🔒 | PS | wishlist | `wishlist_items` |
| `/vault` | `Vault` | 🔒 | PS | vault | `vault_folders`, `vault_files`; Storage bucket `vault` |
| `/recipes` | `Recipes` | 🔒 | PS | recipes, recipe-parse, pantry-match | `recipes`, `recipe_folders`; TheMealDB; Openverse |
| `/birthdays` | `Birthdays` | 🔒 | PS | date-utils | `birthdays` inline |
| `/bucket-list` | `BucketList` | 🔒 | PS | bucket-list | `bucket_list`; Openverse |
| `/tags` | `TagsIndex` | 🔒 | PS | tags | `tags` |
| `/tags/:tagName` | `TagView` | 🔒 | PS | tags | `tags` + `searchByTag` across all six junctions |
| `/settings` | `Settings` | 🔒 | PS | preferences, themes, dashboard, image-cache, media-metadata | `auth.updateUser`, Storage bucket `avatars`, every user table (backup), `user_preferences` |
| `*` | `NotFound` | | — | — | links to `/dashboard` when signed in, otherwise `/login` |

**Deep links:** `/notes?new=1`, `/notes?note=ID` (the editor screen on a phone; Back returns to the list), `/tasks?new=1`, `/tasks?task=ID`, `/media?new=1` (opens Browse),
`/media?media=ID` (opens that title's detail, fetched by id if not loaded), `/work?new=1`,
`/library?tab=prompts|snippets|commands`, `/library?prompt=ID`, `/library?snippet=ID`,
`/settings?section=<id>`. The command palette uses the `?new=1` and `?tab=` forms.

**Navigation lists are kept by hand in four places** — `AppSidebar` `defaultMainNavigation` (14 items;
`/tags` is palette-only), `settings/SidebarSection` `DEFAULT_ORDER`, `lib/route-prefetch.ts` loaders, and
`CommandPalette` items. A new route needs all four plus `App.tsx`. Saved sidebar orders get new default
items appended automatically.

## Pages — what's worth knowing

- **Dashboard:** a responsive 1 / 2 / 4-column grid of 13 widget types (`today`, `stats`, `tasks`,
  `notes`, `media`, `prompts`, `pinned`, `tags`, `countdowns`, `birthdays`, `subscriptions`,
  `calendar-mini`, `ledger`). The layout (type, visible, position, size quarter/half/three-quarters/full)
  lives in `user_preferences` key `dashboard_widgets` via `lib/dashboard.ts`; the loader drops unknown
  types and appends new defaults. Data is one `Promise.allSettled` wave, so a failing table empties only
  its own widget. Calendar-mini events are synthesized client-side. `WidgetManager` shows/hides, drag
  reorders and resizes widgets, and toggles "fill space" (masonry via `MasonryItem`, per device in
  `localStorage.dashboard_fill_space`). The saved layout loads before first paint, so `DEFAULT_WIDGETS`
  never flashes.
- **Notes:** a master/detail layout (single pane with a toggle on mobile) with a Tiptap editor. Autosave
  debounces title and content separately (800 ms) and flushes on note switch, `visibilitychange` and
  `beforeunload`; the status reads "Saving…" from the first keystroke until the write lands. The list
  groups Pinned / Today / This week / Earlier by his local calendar day (`lib/notes-view.ts`). Delete
  has no confirm: the row goes when the 8 s Undo runs out. A realtime channel (`notes-changes`, filtered by `user_id`) syncs other tabs; echoes of
  your own saves are skipped by comparing the server `updated_at` (`lastSavedUpdatedAtRef`). An "Inbox"
  note is auto-created and pinned to the top. `background_color` holds a sticky-note category key.
  Sharing creates or reuses a `shared_notes` row (`/notes/share/:id`, optional `allow_edit`). The list
  paginates client-side, 50 per page.
- **SharedNote:** loads through `get_shared_note`, saves through `update_shared_note` (800 ms debounce)
  into a `contentEditable`; HTML is sanitized on load and on save. No realtime.
- **Tasks:** add form (text + `DatePicker` + tags), To-Do and Completed sections with pinned first;
  overdue is red and due-today amber, with relative labels. Complete and pin write to the database first,
  then update state. AND tag filtering; tags appear on hover on pointer devices and always on touch.
- **Library:** three tabs (tab persisted in `library-active-tab`), all on React Query.
  *Saved text* (`prompts`): a folder rail (pills on a phone) over one list of tap-to-copy rows
  (`components/library/ProjectItemRow.tsx`), a tag filter, copy with a `{{variable}}` fill-in dialog,
  optimistic favourite/pin with rollback, and "Move to Commands" (which deletes the prompt). An item whose
  category names a project (`snippet_folders`, matched by name in `lib/project-items.ts`) is listed under
  that project on Commands, so this tab's folders leave it out (2026-12-20); search and `?prompt=ID` still
  reach it here. The folder field is a picker: projects first, then Saved text folders, or a new one.
  *Snippets:* grouped by project folder (`snippet_folders`) plus "Unfiled", a CodeMirror viewer/editor,
  and secret masking for any language (`lib/secret-mask.ts`).
  *Commands* (`components/library/CommandsTab.tsx`): grouped by project folder, then by free-text
  category; reordered within a category via `reorderCommands`.
- **Media** (`pages/MediaNext.tsx`, the poster wall; the old page `/media/classic` was retired
  2026-12-02 and its address redirects to `/media`). Pick A: the wall is for looking, updating happens in
  one place. Hero = the title he updated last (`wall/hero-pick.ts`); Up next (`wall/UpNext.tsx`: a rail on
  a laptop, a bottom tray on a phone / iPad; `next-up.ts` `upNext`, its "N new this week" is `newThisWeek`,
  the same count as the Dashboard door); Catch up mode (`catchup/CatchUp.tsx`; queue and totals are pure in
  `catchup/session.ts`) walks the Up next titles one card at a time (+1, +5, Caught up, Skip; swipe on
  touch, keys on a laptop) through `useQuickLog`, then a Done screen whose Undo all takes the session back; category chips ("All" pinned), status and sort named once
  ("Reading · 287", "Last read"); poster cards are one tap target (`wall/WallPoster.tsx`); search with
  typo-tolerant close matches. A title opens `wall/TitleSheet` (+1, Catch up, Set place, status,
  category, History by day, Next through Up next; ⋯: Edit details, cover, link, remove). The page ⋯ menu:
  History · Categories (`wall/CategoriesList.tsx`) · Library tools (`wall/LibraryTools.tsx`: links,
  covers, category moves, stats, Undo) · "Undo last import" when there is one. The wall's queries persist on the device
  (`lib/query-persist.ts`); link proposals and the bulk-undo lookup load only when the menu or a link
  sheet opens; lazy covers load near the screen only (`media/near-viewport.ts`).
- **Calendar:** Month, Week and Agenda (rolling 30 days, phone-first) views over `get_calendar_events`,
  filtered client-side (filters in `localStorage.calendar_filters`). `DayDetailModal` → `DayDetail` deep
  links to the source rows; `QuickAddDialog` creates tasks, birthdays or countdowns.
- **MoneyLedger:** accounts (bank / cash / card, with opening balances) and a cumulative "money in hand";
  transfers between accounts; per-account balance tiles; `AccountsManager`, `LedgerCharts` (recharts),
  `LedgerEntryForm` (Enter to save). Month, year and last-used account are remembered. Subscription
  charges are derived, not stored (`deriveSubscriptionCharges`). Categories are seeded once per account
  (`ensureLedgerCategoriesExist`). CSV/JSON export. Currency and locale come from preferences (default
  INR / en-IN).
- **Subscriptions:** Monthly Cost / Yearly Cost / Active / Renews Soon cards, then a list with status and
  renewal countdown. Categories are seeded on first use; deletes are confirmed.
- **Wishlist:** items with a current price and a "buy at" target; every price check is appended to
  `price_history`; items at or under target show as deals (toasted once, then `markDealsNotified`).
- **Vault:** a nested folder tree with files in the private `vault` bucket. Uploads resolve name clashes
  with `DuplicateResolveDialog` (replace / keep both / skip); previews and downloads use short-lived
  signed URLs (`FilePreviewModal`); folders and multi-selections download as zips (jszip, lazily
  imported); `MoveToFolderDialog` excludes the folder's own subtree. No share links. The open folder is
  in the URL (`/vault?folder=<id>`, so Back goes up a folder); a Starred pill lists starred files from every
  folder, and starred files sort first. Deletes wait 8 s with Undo; only a folder delete asks first.
  On a phone the open file is in the URL too (`&file=<id>`, so Back closes it), and the top level leads with
  a sideways "Starred & recent" strip (`vault/VaultPhoneTop`, pure picks in `lib/vault-quick.ts`) over all
  folders folded into one row; the iPad and laptop layouts don't change.
- **Recipes:** folders, favourites, a cook mode, TheMealDB search and import, Openverse image
  suggestions, dictate-or-paste parsing (`DictateParse` → `lib/recipe-parse.ts`), and a pantry matcher
  (`PantryPanel` → `lib/pantry-match.ts`; the pantry lives in `localStorage.recipesPantry`, not in a table).
- **Work:** a projects log (card or table view) with people helped (`PeopleInput` → `helped TEXT[]`),
  month, duration, hours, team, link and status; summary tiles.
- **Birthdays:** hero "next birthday", This month, and All (soonest first); cards show turning-age,
  days-until and zodiac. One shared add/edit dialog with cascading year → month → day selects.
- **Bucket List:** items with a category and a status (dreaming / planned / achieved), a target date and
  Openverse image suggestions.
- **Tags:** `/tags` lists every tag; `/tags/:name` shows notes, tasks, media, prompts, snippets and work
  projects carrying it. Tag badges link there. Its ⋯ menu: Rename (Undo), Merge into… (confirm with counts),
  Delete while unused (Undo); `lib/tag-cleanup.ts` + pure `lib/tag-merge.ts` (`TAG_JUNCTIONS` lists every
  `*_tags` table; a new junction table goes there).
- **Settings:** a searchable rail (`?section=`, default `account`) over eleven section files in
  `src/pages/settings/`, built from `components/settings/primitives.tsx`:

  | Section | Does |
  |---|---|
  | Account | avatar (public `avatars` bucket), display name, email change, per-feature item counts |
  | Appearance | theme family, mode light / dark / system, accent colour, text size, corner radius, reduce motion, background effects |
  | Accessibility | high contrast, underlined links, always-visible focus rings, readable font, reduce motion |
  | Behavior | start page after login, Media default view and sort, Vault default view, Library default tab |
  | Language & region | currency and locale (drive `formatCurrency`) |
  | Dashboard | the WidgetManager, embedded |
  | Sidebar | collapse, drag-reorder the nav |
  | Keyboard | shortcut list; opens the palette |
  | Security | change password (re-authenticates with the current one first) |
  | Data | the one full JSON export (`lib/full-export.ts`: every table in `EXPORT_TABLES` + tag junctions, paged past PostgREST's 1000-row cap; migration 29 tables skipped if absent); restore through `lib/restore.ts` (new rows, FKs remapped, History and the import map remapped by `media_id`; Vault, preferences, link proposals and the journal skipped); Vault usage; clear the cover cache |
  | About | version, environment, external link |

## `src/lib/*`

| Module | Responsibility | Talks to |
|---|---|---|
| `accounts.ts` | ledger accounts; money-in-hand maths (`computeMoneyInHand`, `computeAccountBalances`) | `ledger_accounts` |
| `bucket-list.ts` | bucket-list CRUD, categories and status metadata, image suggestions | `bucket_list`; Openverse |
| `app-update.ts` | PWA updates: `startAppUpdates`, `onRouteChange`, `holdReload`, `consumeUpdatedFlag` (see Providers) | service worker |
| `calendar.ts` | event colour / label / icon maps, grouping by date | — |
| `category-init.ts` | seed default ledger and subscription categories once per account | `ledger_categories`, `subscription_categories`, `user_preferences` (seed flag) |
| `codeSnippets.ts` | snippets and project folders, supported languages, tag wiring; re-exports the secret masking | `code_snippets`, `code_snippet_tags`, `snippet_folders` |
| `commands.ts` | Commands tab CRUD and reorder (projects = `snippet_folders`); `fetchProjectPrompts` (a project's Saved text, `PROJECT_PROMPTS_KEY`) | `commands`, `prompts` |
| `dashboard.ts` | widget types, metadata, default layout, load / save / reset | `user_preferences` (`dashboard_widgets`) |
| `date-utils.ts` | local `YYYY-MM-DD` helpers: `dateToYMD`, `parseYMD`, `formatDateForDisplay`, `formatDateDDMMYYYY`, `isToday`, `addDays` | — |
| `cover-copy.ts` | pure E2 save rule: `urlToSave` (copy → storage URL; action unreachable → the original unless copy-only; other failures → nothing) and `COPY_FAILURE_TEXT` | — |
| `cover-medium.ts` | pure: **the one cover judge**, `coverVerdict(url, type, origin)` → ok / wrong-medium / blocked / unverified (provenance — source, manual, reader — only vouches for an unknown host, never for a wrong medium); plus `coverMedium`, `coverFitsType`, `isUsableCover`, `isHotlinkBlocked`. Runs at write time, in review counts and in `audit:covers`, never at display time | — |
| `edge-function.ts` | `mediaSearchGet` / `mediaSearchUrl`: authenticated GET to `media-search`; `null` on no session, non-2xx or network error. Dev builds honour `VITE_MEDIA_SEARCH_URL` (the local `edge:dev` server); production folds it away | edge function |
| `full-export.ts` | **the one full export**: `EXPORT_TABLES` / `EXPORT_JUNCTIONS`, `runFullExport` (downloads the file; tables not set up yet are skipped, unreadable ones fail it), and a per-tab "complete export this session" flag (`hasFullExportThisSession`, 60 min) that bulk dialogs gate on | every user table |
| `fetch-all.ts` | `fetchAllRows`: page any query past PostgREST's 1000-row cap (needs a fresh, fully ordered query per page) | — |
| `image-cache.ts` | localStorage cover cache with a 24 h TTL, merge-on-write | — |
| `ledger.ts` | entries CRUD, monthly summary (RPC + derived subscription charges), CSV/JSON export, `formatCurrency` | `ledger_entries`, `subscriptions`; RPC `get_monthly_ledger_summary` |
| `logger.ts` | `devLog` (dev-only logging) | — |
| `media-cover.ts` | **the one cover writer**: `setCover` / `setCovers` (compare-and-swap on `cover_pinned = false` and the cover he saw, writes `cover_image` + `cover_origin`, journaled as `kind = 'cover'`, optionally into an existing batch so an import has one Undo; rows are put back if the journal fails), `coverCandidates` ("Change cover…" options; web search only on request), `defaultCover`, `wrongCovers` / `loadWrongCovers` / `fixWrongCovers`. Lazy | `media_tracker`, `media_bulk_journal`, `media_source_meta` / `media_import_map` (read); edge function |
| `media-insights.ts` | pure derivations: continue queue, airing soon, genres, library stats, duplicates (unit-tested) | — |
| `media-bulk.ts` | the bulk-change journal: `writeJournal`, `latestUndoableBatch`, `undoBatch` / `restoreEntries` (compare-and-swap restore; `op = 'insert'` rows are deleted; changed rows skipped and counted), `hasGuard`, `UNGUARDED_COLUMNS` | `media_bulk_journal`, `media_tracker`, `media_progress_log` (undo rows) |
| `media-link.ts` | Media v2 binding: `linkEntry` (link fields + latest-chapter mirror + cover rules judged by `coverVerdict`; never a pinned cover; `keepCover` leaves it alone; `expect` = guarded bulk mode that writes only while title, type, link state and cover still match, else `changed`), `unlinkEntry`, `setCoverPinned`, `refreshLinked` (by id; never lowers a stored latest; never the cover or a user field), `readSourceMeta[Batch]` + `SOURCE_META_SLIM`, `detectMediaV2Schema`. Every write returns an `undo()`; a missing migration returns `needs-migration` | `media_tracker` link columns, `media_source_meta` (read), `media_progress_log` (probe); edge function |
| `media-match.ts` | pure match scoring: title vs all alt titles, type / country gate, year, plausibility; `AUTO_LINK_MIN` 0.9, `REVIEW_MIN` 0.6; near-tie (≤0.05) demotes auto → review only against a *different* work (the same work on two sources isn't a rival). Used by `media-sources`, the dry-run script and tests | — |
| `media-metadata.ts` | reads the legacy `media_metadata` cache for unlinked titles (`fetchMediaMetadataBatch`) and re-exports the pure progress helpers. The Refresh Library sweep and the new-content flag are gone | `media_metadata` |
| `media-update.ts` | the library update pass: `createUpdater` / `getUpdater` (paced, single-flight on the same lock), pure `dueForUpdate`, `latestAired`, `nextReleaseDate`, `planUpdate`, `groupUpdates`; `fetchUpdates` feeds the Updates tab. Lazy | `media_tracker` (latest + `release_date` bookkeeping, guarded); edge `action=detail` |
| `media-progress-write.ts` | **the one progress writer**: `casProgressWrite` (compare-and-swap, re-plan or `ProgressConflictError` on a lost race), `appendProgressLog`, `posOf`; no React, no query cache | `media_tracker`, `media_progress_log` |
| `media-progress.ts` | pure progress types, `computeProgress`, and `nextProgress` (chapter clamp to latest / total; episode season rollover both ways; season floor 1) | — |
| `media-resolve.ts` | the "Link your library" resolver: `createResolver` / `getResolver` (paced, resumable, single-flight via `SOURCE_TRAFFIC_LOCK`), and pure `classify`, `pendingRows`, `orderQueue`, `tally`, `findDuplicates`. Writes proposals only. Lazy | `media_tracker` (read), `media_link_proposals`; edge `action=search` |
| `media-sources.ts` | typed v2 edge wrappers: `searchSources`, `fetchSourceDetail`, `sourcesForType`, `SOURCE_LABEL`; a missing edge action degrades to per-source `unavailable` | edge function (`action=search|detail`) |
| `pantry-match.ts` | "cook with what I have" scoring (pure) | — |
| `preferences.ts` | the `AppPreferences` blob, light/dark/system mode, `applyPreferencesToDOM` | localStorage + `user_preferences` (`app_preferences`) |
| `recipe-parse.ts` | free-text → recipe parser (pure) | — |
| `recipes.ts` | recipes and folders, TheMealDB search / import, image suggestions | `recipes`, `recipe_folders`; TheMealDB; Openverse |
| `restore.ts` | JSON-backup restore: inserts new rows parents-first, remaps every FK and tag link through old → new ids, maps natural-key clashes onto existing rows; never updates or deletes; skips Vault and `user_preferences` | every restorable user table |
| `route-prefetch.ts` | `prefetchRoute`: warm a lazy route chunk on nav hover / focus; `prefetchWhenIdle`: warm his daily pages 1.5 s after the load event (not during the first render); `warmRouteData`: their first data read in memory with the pages' own keys (Media `prefetchWall`, Library commands / projects / project Saved text, Notes unless a failed save is parked), and the opened page's at boot beside its chunk | — |
| `notes-data.ts` | The Notes list read (`fetchNoteRows`), `NOTES_KEY`, the parked-saves key, shared by Notes and the warm-up | `notes`, `note_tags` |
| `secret-mask.ts` | pure secret masking: the snippet viewer, Library rows and list previews (`maskPreviewText`), and `secretRanges` (the same rules as offsets) for the Notes editor's blur (`components/notes/secret-blur.ts`, a Tiptap decoration: display only, a secret shows once the caret goes into it, until the note is switched) | — |
| `subscriptions.ts` | subscriptions and categories, renewal maths, summary, status labels; `getUpcomingRenewals` (Dashboard) | `subscriptions`, `subscription_categories`; RPC `get_upcoming_renewals` |
| `tachimanga/*` | the reader-backup import: `types.ts` (contract, types only), `parse.ts` (main thread: size check, Worker), `parse.worker.ts` + `parse-core.ts` (sql.js over the backup's one `.db`; tables and columns discovered, not assumed; read-only), `plan.ts` (**pure** planner, `IMPORT_MATCH_MIN` 0.95 / `IMPORT_REVIEW_MIN` 0.8 / `IMPORT_NEAR_TIE` 0.05), `limits.ts`. `__fixtures__/make-fixture.ts` builds synthetic `[audit]` backups | — (the apply step lives in `components/media/import/`) |
| `tags.ts` | tag CRUD, validation, palette, per-entity `set*Tags`, `searchByTag` | `tags` + the six junctions |
| `themes.ts` | theme families and `applyTheme` / `getCurrentTheme` / `saveTheme` | — |
| `title-match.ts` | pure: `titleSimilarity` (bigram Dice), `hitMatchesTitle`, `TITLE_MATCH_MIN` 0.6 — a cover / metadata hit must match the typed title | — |
| `utils.ts` | `cn`, `sanitizeHtml`, `sanitizePreview`, `getContrastTextColor` | — |
| `vault.ts` | folder tree, uploads, rename / move / star / delete, signed URLs, zip downloads; `MAX_FILE_BYTES` 25 MB | `vault_folders`, `vault_files`; Storage `vault` |
| `wishlist.ts` | wishlist CRUD, price history, deal detection, `isMissingTableError` | `wishlist_items` |
| `work.ts` | work projects, stats and people rollups, duration helpers, `isMissingTableError` | `work_projects` |

Outside `lib/`: `integrations/supabase/client.ts` (the only client; session in localStorage, auto
refresh), `integrations/supabase/types.ts` (schema types), `types/calendar.ts`.

## Hooks and contexts

| File | What |
|---|---|
| `hooks/useAuth.tsx` | `{ user, loading, signIn, signUp, signOut }`; `getSession` + `onAuthStateChange`; sign-in/out toasts |
| `hooks/usePreferences.tsx` | `{ prefs, loading, update(patch), resetAppearance() }`; applies cached prefs at mount, hydrates from Supabase; `update` applies to the DOM and saves |
| `hooks/useCalendar.ts` | `get_calendar_events` for the visible range (stale responses ignored), client-side filters; `{ events, loading, error, filters, setFilters, refetch }` |
| `hooks/use-document-title.ts` | sets `"<title> · NoteHaven"` (PageShell and the bespoke pages) |
| `hooks/use-media-query.ts`, `hooks/use-mobile.tsx` | `matchMedia` boolean; `useIsMobile()` = max-width 767 px |
| `hooks/use-toast.ts` | shadcn toast store (features import `@/components/ui/use-toast`) |
| `contexts/SidebarContext.tsx` | collapse state in `notehaven_sidebar_collapsed`, synced across tabs; collapsed by default under 1024 px |
| `pages/settings/useProfile.ts` | display name, email and avatar from the auth user's metadata |
| `hooks/media/useMediaLibrary.ts` | the paged library: `useInfiniteQuery` `['mediaItems', status, search, sortBy, sortOrder]` over `media_tracker` + tags, 200 per page, exact count, `keepPreviousData` |
| `hooks/media/useProgressMutation.ts` | the React side of logging: optimistic cache patches, per-title write chaining, toasts; the write itself is `lib/media-progress-write.ts` |

Other Media query keys: `['mediaRails']` (150 active rows by activity, 60 s), `['groupCounts', groups]`
(type / status counts, paged, 30 s), `['sourceMeta', source, id]` (linked detail, 10 min),
`['mediaHistory']` (History, infinite, 30 s), `['mediaTitleIndex']` (every title, paged, only while Browse or
Fix match is open: the "In library" marks), `['mediaBulkLatest']` (the newest undoable bulk batch), `['mediaUpdates']` (the Updates feed),
`['mediaWrongCovers']` (the review and its count), `['mediaStatsAll']` (Library stats over every row). Covers and legacy metadata are `useState` maps, not queries.

## Components

- **Top level:** `AppSidebar` (nav rail, ⌘K button, hover prefetch, drag-orderable; the NoteHaven logo is
  the collapse / expand toggle, "Expand sidebar" / "Collapse sidebar", with no separate chevron button;
  slide-over drawer on mobile), `PageShell` (props `title`, `subtitle`, `icon`, `actions`, `mobileActions`,
  `fullHeight`, `noPadding`, `maxWidth`, `contentClassName`, `documentTitle`), `CommandPalette` (cmdk:
  navigate, four "create" actions, light/dark toggle; once he types, his commands, notes, snippets, saved
  text and Media titles. Titles come from the wall's cached `['mediaWall']` list via a cache subscription,
  never a fetch or a second observer; the rows (`CommandPaletteMedia`, lazy) log +1 through `useQuickLog`
  with the ⌘↵ key or their +1 button, and Enter opens `/media?media=<id>`), `AuroraBackdrop`, `RouteFallback`,
  `ProtectedRoute`, `ConfirmDialog` (every destructive action), `CodeEditor` (CodeMirror 6, languages
  loaded lazily, one-dark in dark mode), `TagBadge`, `CompactTagSelector` (Library, Media, Notes, Tasks,
  Work), `TagFilter` (Library, Notes, Tasks; AND semantics), `TagCloud` (TagsWidget).
- **`calendar/`:** `MonthView`, `WeekView`, `AgendaView`, `CalendarHeader`, `DayDetailModal` + `DayDetail`, `QuickAddDialog`.
- **`dashboard/`:** `WidgetManager`, `WidgetWrapper` (card chrome for 12 of the 13 widgets; Stats renders
  its own), `MasonryItem`, `CircularProgress`, `widgets/*`.
- **`ledger/`:** `AccountsManager`, `LedgerCharts`, `LedgerEntryForm`.
- **`library/`:** `CommandsTab` (+ `MoveToCommandsDialog`).
- **`media/`:** the wall `wall/*` (`TitleSheet`, `WallPoster`, `WallHero`, `AddSheet`, `ImportSheet`,
  `EditDetailsSheet`, `CheckLinksSheet`, `MoveSheet`, `CategorySheet`, `CoverMoveSheet`, `CoverRestoreSheet`,
  `ShowParts`, `PositionEditor`); `HistoryView`, `LibraryStatsDialog`; covers `ChangeCover`, `WrongCovers`,
  `CoverArt` (image with the letter-tile fallback; lazy covers via `near-viewport.ts`), `cover-row.ts`; review
  `ReviewCard` (the link queue); helpers `types.ts`, `progress-view.ts` (pure), `source-meta.ts`,
  `history-labels.ts` (pure), `picker-utils.ts`. `import/`: `apply.ts`, `weekly-apply.ts`, `import-inputs.ts`,
  `selection.ts` (pure), `useBackupGate.ts` + `BackupNote` (the shared backup gate). `link/`: `AutoMatched`,
  `LinkQueue`, `useLinkRun`, `useLinkApprove`, `apply-links.ts`, `link-data.ts`, `MatchCompare`,
  `match-signals.ts` (pure). `stats/`: `WeekInMedia` (the "This week" line atop Up next, opening Week / Month / Year
  stats; read-only from `media_progress_log`), `useMediaStats`, `week-stats.ts` (pure). Gone with the old page (2026-12-02): `MediaTracker`, `LibraryGrid`,
  `MediaDetailView`/`Panel`, `MediaEditForm`, `LogSheet`, `SourcePicker`, `UpdatesView`, the rails, `sniff`.
- **`recipes/`:** `DictateParse`, `PantryPanel`, `CookMode` (full-screen, one step at a time), `cook-steps.ts` (pure). **`settings/`:** `primitives.tsx`.
- **`vault/`:** `VaultFileCard`, `VaultFolderCard`, `FilePreviewModal`, `MoveToFolderDialog`, `DuplicateResolveDialog`.
- **`work/`:** `ProjectCard`, `ProjectTable`, `PeopleInput`.
- **`ui/`:** a trimmed shadcn set (alert-dialog, badge, button, card, checkbox, command, dialog,
  dropdown-menu, hover-card, input, label, popover, progress, select, separator, sheet, skeleton, switch,
  tabs, textarea, toast, toaster, tooltip) plus custom `DatePicker`, `empty-state`, `filter-pill.ts`
  (`filterPill(active)` class helper) and `motion.tsx`. `button`'s `variant="gradient"` is retired: an alias
  of `default` kept so old call sites read right; new code uses `default`. There is no chart, form or
  sonner primitive.

## Styling, themes and preferences

- **Rules first:** `docs/UI-RULES.md` says how the tokens are used (one accent, one primary per screen,
  gradient only on the logo, the Media hero and progress fills, no glow at rest, 12 px text floor, 44 px
  touch targets). When a screen and that file disagree, the screen is wrong.
- **Tokens:** HSL CSS variables on `:root` and `.dark` in `src/index.css`, mapped in `tailwind.config.ts`
  (`hsl(var(--x))`, plus `shadow-glow*`). Aurora adds `--accent-2[-hover]`, `--glow`,
  `--gradient-brand[-soft]`, `--glow-sm/md/lg` (the glow tokens remain for focus and legacy call sites;
  UI-RULES §3 keeps glow off buttons, cards and icons). Font: Inter, self-hosted (`public/fonts`, variable latin + latin-ext, `@font-face` in `index.css`, latin preloaded in `index.html`; no Google Fonts request). `tailwind.config.ts`
  adds a `touch:` variant (`@media (pointer: coarse)`) and makes `text-xs` `max(0.75rem, 12px)`.
- **Utilities** (`index.css`; `.gradient-text` is retired from titles and numbers by UI-RULES §3):
  `.gradient-text[-soft]`, `.bg-gradient-brand[-soft]`, `.zen-card`,
  `.aurora-card`, `.glass` / `.glass-strong`, `.glow`, `.chip-tint`, `.hover-lift`, `.loading-shimmer`,
  `.animate-fade-in`, `.animate-glow-pulse`, `.animate-float`, `.stagger-item`, `.animate-route`; Tiptap
  styles under `.ProseMirror`, `#rich-editor`, `.note-preview`.
- **Theme families** (`lib/themes.ts`): `aurora` (default), `netflix`, `prime`, each with a light and a
  dark palette. `applyTheme(name, mode)` disables transitions, writes every token inline on `<html>`,
  reskins `--sidebar-*`, and sets `data-theme="<name>-<mode>"`. Legacy names migrate to aurora.
- **Mode:** `localStorage.theme` = `light` | `dark` | `system` (unset = dark). An inline script in
  `index.html` adds `.dark` before first paint; the full palette arrives on mount. The command palette's
  toggle writes only `light` / `dark`.
- **Preferences** (`lib/preferences.ts`): one `AppPreferences` object (accent, font size, radius, reduced
  motion, background effects, high contrast, underlined links, focus rings, readable font, start page,
  currency, locale), stored in `localStorage.app_preferences` for first paint and in `user_preferences`
  (`app_preferences`) across devices; the remote copy wins on load. `applyPreferencesToDOM` overrides
  `--primary` / `--ring` / `--glow` from the accent, rescales `--radius*`, sets the root font size and
  toggles `.reduce-motion`, `.high-contrast`, `.underline-links`, `.always-focus`, `.dyslexia-font`.
- **Motion:** framer-motion via `components/ui/motion.tsx` (`PageTransition`, `FadeIn`, `Stagger`,
  `StaggerItem`, `staggerItem` variants). `prefers-reduced-motion` and the reduce-motion preference both
  neutralise animation, including the backdrop.

## localStorage keys

Two `sessionStorage` keys: `notehaven.fullExportAt` (`lib/full-export.ts`, the per-tab "complete export
in this session" stamp that bulk dialogs gate on) and `app-updated:v1` (`lib/app-update.ts`, set just
before an automatic update reload so the toast shows once).

| Key | Owner |
|---|---|
| `theme`, `app-theme` | `lib/preferences.ts`, `lib/themes.ts`, `index.html`, `CommandPalette` |
| `app_preferences` | `lib/preferences.ts` |
| `notehaven_sidebar_collapsed` | `contexts/SidebarContext.tsx` |
| `sidebar-order` | `AppSidebar`, `settings/SidebarSection` |
| `palette-recent:v1` | `CommandPalette` (the last 5 commands, notes, snippets or saved texts picked from ⌘K: `{kind, id}` only, no titles or text; titles are looked up when shown) |
| `dashboard_fill_space` | `Dashboard`, `settings/DashboardSection` |
| `calendar_filters` | `hooks/useCalendar.ts` |
| `library-active-tab` | `Library`, `settings/BehaviorSection` |
| `mediaLinkRun:v1` (`running` / `paused`) | `media/link/useLinkRun.ts` (this device's Link-your-library intent; the progress itself is on the server) |
| `mediaCoverCopyFailed:v1` | `media/copy-failures.ts` (image URLs whose cover copy failed for a lasting reason, 7 days) |
| `notehaven.wallTop:v1` | `media/wall/top-reserve.ts` (per width class: the px height the hero took last time, reserved on the next load) |
| `mediaNudgeSnooze:v1` | `media/nudges/nudges.ts` (title id → until when "Keep it" snoozes it: 90 days) |
| `mediaNudgeBatch:v1` | `media/nudges/nudges.ts` (this week's tidy-up batch: ids, done, closed) |
| `mediaNeverStartedOffer:v1` | `media/nudges/useNeverStartedOffer.ts` (the one-shot "never started → Plan to Watch" offer: done or dismissed) |
| `notehaven.queryCache` (IndexedDB, not localStorage) | `lib/query-persist.ts` (the Media wall's queries between visits: listed keys only, tied to his user id, deleted on sign-out, dropped when `PERSIST_SHAPE` changes) |
| `mediaImportCategoryMap:v1` | `media/import/import-inputs.ts` (reader shelf → status; device-only, never synced) |
| `mediaImportShelfRules:v1` / `mediaImportTies:v1` | `media/import/import-inputs.ts` (weekly import: each shelf's rule — category / list / don't sync, plus a status for new titles — and remembered skips; device-only) |
| `media_images_v2`, `media_image_sources_v2`, `media_images_stamp_v2` | `lib/image-cache.ts` |
| `ledgerLastAccountId`, `ledgerSelectedMonth`, `ledgerSelectedYear` | `MoneyLedger` |
| `recipesPantry` | `Recipes` |
| `notesLast:v1` / `notesNotebook:v1` | `Notes` (the last opened note id and the chosen notebook chip; this device only) |
| `vault-view` | `Vault`, `settings/BehaviorSection` |
| `vaultRecent:v1` | `Vault` (phone "Starred & recent" strip: the files he opened last on this device; `lib/vault-quick.ts`) |
| `vaultFoldersOpen:v1` | `Vault` (phone top level: the folded Folders row open or closed) |
| `sb-<project-ref>-auth-token` | the Supabase client (session) |

## Window events

| Event | Dispatched by | Heard by |
|---|---|---|
| `open-command-palette` | `AppSidebar` search button, `settings/KeyboardSection` | `CommandPalette` |
| `sidebar-order-changed` | `settings/SidebarSection` (save / reset) | `AppSidebar` |

## Build and tooling

- **Vite** (`vite.config.ts`): dev server on host `::`, port 8080; `@vitejs/plugin-react-swc`;
  `lovable-tagger` in development mode only; alias `@` → `./src`. `manualChunks` splits `editor` (Tiptap +
  ProseMirror), `codemirror` (core only — each language grammar is its own lazy chunk), `charts`
  (recharts / d3), `motion`, `icons`, `supabase`, `query` and `react-vendor`.
- **PWA** (`vite-plugin-pwa`): `autoUpdate`, `injectRegister: false` (registration and update checks are
  `lib/app-update.ts`); dark `#141414` theme and background colours; Workbox
  precaches the build, the Inter files included (except the import's `parse.worker-*.js`, fetched only when used), and has no runtime
  cache at all: the Supabase one was removed (UX-35).
- **TypeScript:** `tsconfig.app.json` covers `src/` and is loose (`strict: false`). The root
  `tsconfig.json` only holds references (`files: []`), so run `npm run typecheck`, not bare `tsc`.
- **ESLint** (`eslint.config.js`, flat config): JS + typescript-eslint recommended, react-hooks
  recommended, `react-refresh/only-export-components` as a warning, `@typescript-eslint/no-unused-vars` off.
- **Tests:** Vitest (`npm test`, `vitest.config.ts`: node environment, `@/` alias, separate from
  `vite.config.ts`) runs `src/**/*.test.ts` and `supabase/functions/**/*.test.ts` (323 tests in 32 files
  on 2026-09-29): `lib/__tests__/` (matching, progress and its writer, linking incl. guarded and
  copy-first, the resolver, the update pass, covers and cover copy, the bulk journal, export / restore,
  the display fetcher, app updates; stubbed clients), `lib/tachimanga/__tests__/` (`parse-core` against
  synthetic fixtures through real sql.js, `plan`), `components/media/__tests__/` (import, link, cover-fix,
  source-meta, progress-view, status, history labels, view switch) and the edge's `adult`, `cover-thumb`,
  `cover-copy` (every SSRF guard and cap), `source-fetch`, `v2-*` (find, relax, batch, detail_batch, parts) and `v2-aired`. Fixtures are synthetic `[audit]` data only.
  `scripts/__tests__/media-insights.test.ts` (`npm run test:insights`) stays a plain `tsx` script.
- **CI:** `.github/workflows/ci.yml` (GitHub Actions, Node 20): `npm ci` → lint → `test:insights` →
  `npm test` → build → esbuild parse of the edge function.
