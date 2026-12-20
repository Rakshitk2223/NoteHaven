// Adding a title: the row first, the details after.
//
// addEntry inserts his row (title, category, status, progress) and returns at
// once: the title is in his library before any source is asked. If he picked
// a search result, a LINK JOB then runs in the background through the existing
// writer (media-link linkEntry): source id, latest chapter, the cover (copied
// to NoteHaven storage, E2) and the description (the edge fills media_source_meta).
//
// A job that fails stays visible as data on that title, "couldn't fetch
// details · retry", never as a toast suffix. Jobs survive a reload in
// localStorage; one that was mid-flight when the page went away comes back as
// failed, with retry. No cover is inserted with the row on purpose: linkEntry
// copies the source's art, and a raw hotlink saved first would make it skip
// the copy (it only replaces a cover that differs).

import { supabase } from '@/integrations/supabase/client';
import type { TablesInsert } from '@/integrations/supabase/types';
import { holdReload } from '@/lib/app-update';
import { linkEntry, refreshLinked, setStructure, type MediaLinkFailure, type StructureLink } from '@/lib/media-link';
import { fetchSourceDetail, type Candidate } from '@/lib/media-sources';
import { isKnownType, kindOf, isReadingType, typeNames } from '@/lib/media-types';
import { statusOptionsFor } from '@/components/media/types';

/**
 * A search result that may stand for a whole SHOW: the entry that gives the art
 * and description (AniList's season 1, say) plus the show its seasons and airing
 * come from (migration 31). The edge's collapsed-show shape is backend's; this
 * is the one field the add flow needs from it.
 */
export type AddableCandidate = Candidate & { structure?: StructureLink | null; parts?: unknown[] };

// The search row's parts (a show's seasons / films, from find), kept per title so
// its first open shows the watch order at once instead of waiting ~5 s for the
// parts walk. Read by useShowParts until the walk is stored; small and local.
const FIND_PARTS_KEY = 'notehaven.mediaFindParts:v1';
const FIND_PARTS_MAX = 60;

export function rememberFindParts(id: number, parts: unknown[] | undefined): void {
  if (!parts?.length) return;
  try {
    const all = JSON.parse(localStorage.getItem(FIND_PARTS_KEY) ?? '{}') as Record<string, unknown[]>;
    all[String(id)] = parts;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - FIND_PARTS_MAX))) delete all[k];
    localStorage.setItem(FIND_PARTS_KEY, JSON.stringify(all));
  } catch { /* the walk still fills them */ }
}

export function findPartsOf(id: number): unknown[] | null {
  try {
    const all = JSON.parse(localStorage.getItem(FIND_PARTS_KEY) ?? '{}') as Record<string, unknown[]>;
    return Array.isArray(all[String(id)]) ? all[String(id)] : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Link jobs
// ---------------------------------------------------------------------------

export type LinkJobState =
  /** Linking now: show the candidate's cover and "getting details…". */
  | 'linking'
  /** Linked, but the source didn't answer: no description / latest yet. Retry fetches them. */
  | 'no-details'
  /** The link itself didn't save. Retry links again. (A page that went away mid-link leaves it
   *  'linking': resumeLinkJobs picks it up on the next app open.) */
  | 'failed';

export interface LinkJob {
  id: number;
  title: string;
  candidate: AddableCandidate;
  state: LinkJobState;
  /** Plain words for the row, when not linking. */
  message?: string;
  at: number;
  /** A title he already had ("Can't update · tap to link"): its cover follows the normal rules, not a new title's. */
  existing?: boolean;
}

const STORE_KEY = 'notehaven.mediaLinkJobs';
let jobs: Map<number, LinkJob> | null = null;
const subs = new Set<() => void>();
const linkedSubs = new Set<(id: number) => void>();

function load(): Map<number, LinkJob> {
  if (jobs) return jobs;
  jobs = new Map();
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORE_KEY) : null;
    const list = raw ? (JSON.parse(raw) as LinkJob[]) : [];
    for (const j of Array.isArray(list) ? list : []) {
      if (!j || typeof j.id !== 'number' || !j.candidate) continue;
      // Still "linking": the page went away mid-link. It stays "Linking…" and resumeLinkJobs
      // (run on every app open) finishes it; never "Can't update" with no word.
      jobs.set(j.id, j);
    }
  } catch { /* corrupt or blocked storage: start empty */ }
  return jobs;
}

function save() {
  try {
    if (typeof localStorage === 'undefined') return;
    const list = [...load().values()];
    if (list.length) localStorage.setItem(STORE_KEY, JSON.stringify(list));
    else localStorage.removeItem(STORE_KEY);
  } catch { /* quota / blocked: the in-memory state still shows */ }
}

/** Stable snapshot per change, for useSyncExternalStore. */
let snapshot: ReadonlyMap<number, LinkJob> = new Map();
function setJob(id: number, job: LinkJob | null) {
  const m = load();
  if (job) m.set(id, job); else m.delete(id);
  snapshot = new Map(m);
  save();
  for (const fn of subs) { try { fn(); } catch { /* ignore */ } }
}

export function linkJobs(): ReadonlyMap<number, LinkJob> {
  if (!jobs) { load(); snapshot = new Map(jobs!); }
  return snapshot;
}
export const getLinkJob = (id: number): LinkJob | undefined => linkJobs().get(id);
export function subscribeLinkJobs(fn: () => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; }
/** Fires when a title's link (or its retried details) landed: refresh that row. */
export function onLinked(fn: (id: number) => void): () => void { linkedSubs.add(fn); return () => { linkedSubs.delete(fn); }; }

/** Every cache a landed link changes: the lists, the wall, an open sheet's parts and description. */
export const LINKED_KEYS = ['mediaWall', 'dashboardMediaDoor', 'showParts', 'sourceMetaOne'] as const;

/**
 * For the PAGE (not a sheet that closes): whenever any link lands (add, link to
 * yours, tap to link, Retry), invalidate what shows it, so the poster and an
 * open title sheet update in place. Returns the unsubscribe.
 */
export function watchLinked(invalidate: (key: string) => void): () => void {
  return onLinked(() => { for (const k of LINKED_KEYS) invalidate(k); });
}

const failureText = (reason: MediaLinkFailure, message?: string): string =>
  reason === 'needs-migration' ? 'Linking needs the latest database update.'
    : reason === 'source-unavailable' ? 'Couldn’t fetch details.'
      : message ? `Couldn’t link: ${message}` : 'Couldn’t link.';

/**
 * The show-structure half of a link: save it, then fetch the show once so its
 * seasons are in media_source_meta. Before migration 31 it quietly does nothing
 * (the title still links, with today's behaviour). Returns a message on failure.
 */
/** Undo for the last link of each title made here (a single link has its own Undo). */
const linkUndos = new Map<number, () => Promise<boolean>>();

/** Set the show a title belongs to and fetch its seasons. A message when that failed; its undo when it saved. */
async function linkStructure(id: number, s: StructureLink | null | undefined): Promise<{ message: string | null; undo: (() => Promise<boolean>) | null }> {
  if (!s) return { message: null, undo: null };
  const r = await setStructure(id, s);
  if (r.ok === false) return { message: r.reason === 'needs-migration' || r.reason === 'not-found' ? null : 'Couldn’t save the season list.', undo: null };
  const d = await fetchSourceDetail(s.source, s.source_id, 'Series').catch(() => null);
  return { message: d ? null : 'Couldn’t fetch the season list.', undo: r.undo };
}

/** Remember how to take this link off again: the structure first, then the link fields (cover included). */
function keepUndo(id: number, linkUndo: () => Promise<boolean>, st: (() => Promise<boolean>) | null = null) {
  linkUndos.set(id, async () => {
    if (st) await st().catch(() => false);
    return linkUndo();
  });
}

/**
 * Take a link made here off again: link fields back to what they were (source,
 * link status, cover and its pin), the structure link removed. False when
 * there's nothing to undo or it changed since.
 */
export async function undoLink(id: number): Promise<boolean> {
  const u = linkUndos.get(id);
  if (!u) return false;
  linkUndos.delete(id);
  const ok = await u().catch(() => false);
  setJob(id, null);
  return ok;
}

export const canUndoLink = (id: number): boolean => linkUndos.has(id);

/** A link a live page started finishes well inside this; one still "linking" after it was left behind. */
export const LINK_STALE_MS = 90_000;

async function runLink(id: number, title: string, candidate: AddableCandidate, mode: 'link' | 'details', existing = false) {
  return runLinkNow(id, title, candidate, mode, existing);
}

/**
 * Finish the links a page left half done (he added a title and left within
 * seconds): run on every app open once he's signed in. A job still "linking"
 * for LINK_STALE_MS was left behind: claimed (its time reset, so a second tab
 * opening now leaves it alone) and run again. A younger one may still be
 * running in another tab: it's looked at again when it would turn stale.
 * Resolves with how many were resumed now.
 */
export async function resumeLinkJobs(now = Date.now(), schedule: (fn: () => void, ms: number) => void = (fn, ms) => { setTimeout(fn, ms); }): Promise<number> {
  const pending = [...load().values()].filter((j) => j.state === 'linking');
  const stale = pending.filter((j) => now - (j.at ?? 0) >= LINK_STALE_MS);
  const young = pending.filter((j) => now - (j.at ?? 0) < LINK_STALE_MS);
  if (young.length) {
    const wait = Math.max(...young.map((j) => LINK_STALE_MS - (now - (j.at ?? 0)))) + 1000;
    schedule(() => { void resumeLinkJobs(); }, wait);
  }
  await Promise.all(stale.map((j) => runLinkNow(j.id, j.title, j.candidate, 'link', !!j.existing)));
  return stale.length;
}

/** onLinked: called once the link itself is written, before its details are fetched behind it. */
async function runLinkNow(id: number, title: string, candidate: AddableCandidate, mode: 'link' | 'details', existing = false, onLinked?: () => void): Promise<void> {
  rememberFindParts(id, candidate.parts);
  const base = { id, title, candidate, ...(existing ? { existing: true } : {}) };
  setJob(id, { ...base, state: 'linking', at: Date.now() });
  const hold = `media-add-link-${id}`;
  holdReload(hold, true);
  try {
    if (mode === 'details') {
      const r = await refreshLinked(id);
      if (r.ok === false) {
        if (r.reason === 'not-found') { setJob(id, null); return; }
        if (r.reason === 'not-linked') { await runLinkNow(id, title, candidate, 'link', existing); return; }
        setJob(id, { ...base, state: 'no-details', message: failureText(r.reason, r.message), at: Date.now() });
        return;
      }
      const shape = await linkStructure(id, candidate.structure);
      if (shape.message) { setJob(id, { ...base, state: 'no-details', message: shape.message, at: Date.now() }); return; }
    } else {
      // Linked from the result he tapped, with no source call first (the fromProposal path): the poster
      // flips in one write instead of waiting 2–4 s for the source's details. Counts and seasons follow.
      const r = await linkEntry(id, candidate, { isNew: !existing, fromProposal: true, coverBehind: true });
      if (r.ok === false) {
        if (r.reason === 'not-found') { setJob(id, null); return; } // the row is gone (Undo): nothing to show
        setJob(id, { ...base, state: 'failed', message: failureText(r.reason, r.message), at: Date.now() });
        return;
      }
      keepUndo(id, r.undo);
      setJob(id, null);
      for (const fn of linkedSubs) { try { fn(id); } catch { /* ignore */ } }
      onLinked?.();
      // The cover is copied right behind the link: the poster picks it up when it lands.
      void r.coverBehind?.then((landed) => { if (landed) for (const fn of linkedSubs) { try { fn(id); } catch { /* ignore */ } } });
      // Behind it: the source's details by id (latest chapter, the shared meta) and a show's season list.
      const [detail, shape] = await Promise.all([refreshLinked(id).catch(() => null), linkStructure(id, candidate.structure)]);
      if (!linkUndos.has(id)) { await shape.undo?.().catch(() => false); return; } // he took the link off meanwhile
      keepUndo(id, r.undo, shape.undo);
      const missed = !detail || (detail.ok === false && detail.reason !== 'not-found');
      if (missed || shape.message) {
        // Linked (id, cover from the search result) but a source didn't answer.
        setJob(id, { ...base, state: 'no-details', message: shape.message ?? 'Couldn’t fetch details.', at: Date.now() });
        for (const fn of linkedSubs) { try { fn(id); } catch { /* ignore */ } }
        return;
      }
      if (detail && detail.ok === false) return; // the row is gone
      for (const fn of linkedSubs) { try { fn(id); } catch { /* ignore */ } } // counts and seasons landed
      return;
    }
    setJob(id, null);
    for (const fn of linkedSubs) { try { fn(id); } catch { /* ignore */ } }
  } catch (e) {
    setJob(id, { ...base, state: 'failed', message: e instanceof Error ? `Couldn’t link: ${e.message}` : 'Couldn’t link.', at: Date.now() });
  } finally {
    holdReload(hold, false);
  }
}

/** Retry a failed job: links again, or fetches the missing details for a linked title. */
export function retryLink(id: number): Promise<void> {
  const j = getLinkJob(id);
  if (!j || j.state === 'linking') return Promise.resolve();
  return runLink(id, j.title, j.candidate, j.state === 'no-details' ? 'details' : 'link', !!j.existing);
}

/**
 * "Can't update · tap to link": bind a title he already has to the result he
 * picked. Same job, same states and retry as an add; his title, status and
 * progress are never touched (user-owned), and the cover follows the normal
 * rules (a pinned or good cover stays). The update pass then keeps it current.
 */
export async function linkExisting(id: number, title: string, candidate: AddableCandidate): Promise<{ linked: boolean }> {
  const j = getLinkJob(id);
  if (j?.state === 'linking') return { linked: false };
  // Settles when the link is written, not after its details: those are source calls that can queue
  // behind the update pass for seconds, and "Linking…" sat on screen meanwhile. They follow behind.
  let landed: () => void = () => {};
  const written = new Promise<void>((r) => { landed = r; });
  await Promise.race([written, runLinkNow(id, title, candidate, 'link', true, landed)]);
  const after = getLinkJob(id);
  return { linked: canUndoLink(id) && (!after || after.state !== 'failed') };
}

/** Keep the title as it is (unlinked, or linked without details) and stop showing the job. */
export function dismissLink(id: number): void { setJob(id, null); }

// ---------------------------------------------------------------------------
// Category memory (the bare save uses his last one)
// ---------------------------------------------------------------------------

const LAST_KEY = 'notehaven.mediaLastCategory';

export function lastCategory(): string {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(LAST_KEY) : null;
    if (v && isKnownType(v)) return v;
  } catch { /* ignore */ }
  return typeNames()[0];
}

function rememberCategory(type: string) {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(LAST_KEY, type); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Adding
// ---------------------------------------------------------------------------

export interface AddInput {
  /** His display name (what he typed, or the result's title). */
  title: string;
  /** The category; a picked result's inferred one unless he changed it. */
  type: string;
  /** Default: the first status for the type (Reading / Watching); a one-shot (film) is Plan to Watch. */
  status?: string;
  /** Chapter (reading) or episode (watching) he's on. */
  progress?: number | null;
  /** The search result he tapped (a collapsed show carries its structure); null/undefined = save as typed. */
  candidate?: AddableCandidate | null;
  platform?: string | null;
  resume_url?: string | null;
}

export type AddOutcome =
  /** The row exists now; `linking` = a link job is running for it. */
  | { kind: 'added'; id: number; title: string; linking: boolean }
  /** That exact source entry is already tracked: open it instead. */
  | { kind: 'exists'; id: number };

/** The row to insert (pure; exported for tests). */
export function buildInsert(userId: string, input: AddInput): TablesInsert<'media_tracker'> {
  const kind = kindOf(input.type);
  const progress = input.progress ?? null;
  return {
    user_id: userId,
    title: input.title.trim().replace(/\s+/g, ' '),
    type: input.type,
    // A film (one-shot category) goes on the list to watch; marking it watched is one tap ("Watched").
    status: input.status ?? (kind === 'one-shot' ? 'Plan to Watch' : statusOptionsFor(isReadingType(input.type), false)[0]),
    current_chapter: kind === 'chapters' ? progress : null,
    current_episode: kind === 'episodes' ? progress : null,
    current_season: kind === 'episodes' ? 1 : null,
    ...(input.platform !== undefined ? { platform: input.platform } : {}),
    ...(input.resume_url !== undefined ? { resume_url: input.resume_url } : {}),
  } as TablesInsert<'media_tracker'>;
}

/**
 * Insert his row now; link it in the background when he picked a result.
 * Throws (with a message) only when the row itself couldn't be saved.
 */
export async function addEntry(input: AddInput): Promise<AddOutcome> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) throw new Error('Not signed in');
  const row = buildInsert(userId, input);
  if (!row.title) throw new Error('A title is needed');
  const c = input.candidate ?? null;

  if (c) {
    // Already tracked under this exact source entry? A failed check doesn't block
    // the add: a rare duplicate beats refusing to save what he typed.
    const { data: existing } = await supabase.from('media_tracker').select('id')
      .eq('user_id', userId).eq('source', c.source).eq('source_id', c.source_id).limit(1);
    if (existing && existing.length) return { kind: 'exists', id: existing[0].id };
  }

  const { data: created, error } = await supabase.from('media_tracker').insert([row]).select('id').single();
  if (error || !created) throw new Error(error?.message || 'Couldn’t add');
  rememberCategory(input.type);
  if (c) void runLink(created.id, row.title!, c, 'link');
  return { kind: 'added', id: created.id, title: row.title!, linking: !!c };
}

/** "Save as typed — Enter": the bare title, in `category` or his last one. */
export function saveBare(title: string, category?: string): Promise<AddOutcome> {
  return addEntry({ title, type: category ?? lastCategory(), candidate: null });
}

/** Undo an add: remove the row it created (and any job for it). */
export async function removeAdded(id: number): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) return false;
  const { error } = await supabase.from('media_tracker').delete().eq('id', id).eq('user_id', userId);
  if (error) return false;
  setJob(id, null);
  return true;
}

/** Tests only. */
export function resetLinkJobs(): void { jobs = null; snapshot = new Map(); subs.clear(); linkedSubs.clear(); linkUndos.clear(); }
