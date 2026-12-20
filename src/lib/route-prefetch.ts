/**
 * Route chunk prefetching. Each route is a React.lazy chunk (see App.tsx). When
 * the user hovers/focuses a nav link we kick off that chunk's dynamic import so
 * it's already in cache by the time they click — turning the lazy-load pause
 * into an instant transition. Vite dedupes these against App.tsx's own
 * import()s, so we just warm the same chunk.
 *
 * His daily pages' DATA is warmed too (warmRouteData), in memory only: the same query keys and
 * fetchers the pages use, so their first visit paints at once instead of waiting one round trip.
 * Nothing here writes to disk (the Media wall's own IndexedDB copy is lib/query-persist's).
 */
import type { QueryClient } from "@tanstack/react-query";
// Already in the entry chunk (the ⌘K palette reads them), so static: a dynamic import() would split nothing.
import { fetchCommands, fetchProjectPrompts, PROJECT_PROMPTS_KEY } from "@/lib/commands";
import { fetchFolders } from "@/lib/codeSnippets";

const loaders: Record<string, () => Promise<unknown>> = {
  "/dashboard": () => import("@/pages/Dashboard"),
  "/calendar": () => import("@/pages/Calendar"),
  "/work": () => import("@/pages/Work"),
  "/library": () => import("@/pages/Library"),
  "/prompts": () => import("@/pages/Library"),
  "/media": () => import("@/pages/MediaNext"),
  "/tasks": () => import("@/pages/Tasks"),
  "/notes": () => import("@/pages/Notes"),
  "/birthdays": () => import("@/pages/Birthdays"),
  "/ledger": () => import("@/pages/MoneyLedger"),
  "/subscriptions": () => import("@/pages/Subscriptions"),
  "/wishlist": () => import("@/pages/Wishlist"),
  "/settings": () => import("@/pages/Settings"),
  "/vault": () => import("@/pages/Vault"),
  "/recipes": () => import("@/pages/Recipes"),
  "/bucket-list": () => import("@/pages/BucketList"),
  "/tags": () => import("@/pages/TagsIndex"),
};

/** The app's QueryClient, handed over by App.tsx (data warm-ups need it). */
let client: QueryClient | null = null;
export function setPrefetchClient(qc: QueryClient): void { client = qc; }

/** Data each route reads first, fetched with the route's own keys and fetchers (memory only). */
const dataWarmers: Record<string, (qc: QueryClient) => Promise<unknown>> = {
  "/media": (qc) => import("@/hooks/media/useWallLibrary").then((m) => m.prefetchWall(qc)),
  "/library": (qc) => Promise.all([
    qc.prefetchQuery({ queryKey: ["commands"], queryFn: fetchCommands }),
    qc.prefetchQuery({ queryKey: ["snippetFolders"], queryFn: fetchFolders }),
    qc.prefetchQuery({ queryKey: PROJECT_PROMPTS_KEY, queryFn: fetchProjectPrompts }),
  ]),
  // Not while a failed save is parked: the page's own read re-applies it, a warm copy wouldn't.
  "/notes": (qc) => import("@/lib/notes-data").then((n) => (n.hasParkedNoteSaves() ? undefined
    : qc.prefetchQuery({ queryKey: n.NOTES_KEY, queryFn: () => n.fetchNoteRows(), retry: 0 }))),
};

const warmed = new Set<string>();

/** Start a route's first data read now (signed in only: the caller checks). Once per path per app load;
 *  prefetchQuery skips data that's already cached and fresh. */
export function warmRouteData(path: string): void {
  const warm = dataWarmers[path];
  if (!client || !warm || warmed.has(path)) return;
  warmed.add(path);
  warm(client).catch(() => warmed.delete(path));
}

const prefetched = new Set<string>();

export function prefetchRoute(path: string): void {
  if (prefetched.has(path)) return;
  const loader = loaders[path];
  if (!loader) return;
  prefetched.add(path);
  // Swallow errors (e.g. offline) and allow a later retry.
  loader().catch(() => prefetched.delete(path));
}

/** How long after the window's load event the warm-up waits, so the page he opened renders first. */
const SETTLE_MS = 1500;

/**
 * Warm a few routes once the page he opened has rendered. Hover/focus prefetch never fires on a phone or
 * iPad, so his daily pages are warmed here. Waits for the load event plus SETTLE_MS, then the next idle
 * moment: started at the first idle moment, the warm-up (Notes pulls in the ~90 KB gz editor) shared the
 * connection and the main thread with the opening page's own chunks and first render.
 * Safari has no requestIdleCallback: a short timeout stands in.
 */
export function prefetchWhenIdle(paths: string[]): void {
  const run = () => paths.forEach((p) => { prefetchRoute(p); warmRouteData(p); });
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
  const idle = () => {
    if (typeof w.requestIdleCallback === "function") w.requestIdleCallback(run, { timeout: 2000 });
    else window.setTimeout(run, 200);
  };
  const start = () => window.setTimeout(idle, SETTLE_MS);
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
