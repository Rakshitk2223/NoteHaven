// Tachimanga import · what the planner reads from NoteHaven, and the device-only
// category → status mapping. Loaded lazily with the Import… dialog.
//
// PRIVACY: category NAMES never leave this browser. The mapping lives in
// localStorage only (never the DB, logs or toasts).
import { supabase } from '@/integrations/supabase/client';
import type {
  CategoryMap, ImportPlan, PlanImportMapRow, PlanOptions, PlanTrackerRow, ReaderTitle,
} from '@/lib/tachimanga/types';
import { readingTypeNames } from '@/lib/media-types';
import { liveTitles, loadMergedRows, mergedNames, mergedTargets, type MergedRow } from '@/lib/media-live';
import { SHELF_STATUSES, type ShelfRule, type ShelfRules, type ShelfStatus, type TieMemory } from '@/lib/tachimanga/weekly';

const PAGE = 1000;

/** His reading-type rows (the only ones an import can touch), paged past 1000, with linked alt titles. */
export async function loadTrackerRows(): Promise<PlanTrackerRow[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) throw new Error('Not signed in');
  // cover_origin rides along (not a planner field) so a cover undo restores it exactly.
  const cols = 'id, title, type, status, current_chapter, cover_image, cover_pinned, cover_origin, link_status, source, source_id, platform, reader_latest_chapter, last_activity_at';
  const rows: PlanTrackerRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await liveTitles(supabase.from('media_tracker').select(cols)
      .eq('user_id', userId)).in('type', readingTypeNames()).order('id').range(from, from + PAGE - 1);
    if (error) throw error;
    const page = (data ?? []) as unknown as PlanTrackerRow[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  // The planner's third match step: a linked row's source alt titles.
  const linked = rows.filter((r) => r.link_status === 'linked' && r.source && r.source_id);
  const bySource = new Map<string, PlanTrackerRow[]>();
  for (const r of linked) {
    const k = r.source!;
    bySource.set(k, [...(bySource.get(k) ?? []), r]);
  }
  for (const [source, list] of bySource) {
    for (let i = 0; i < list.length; i += 200) {
      const chunk = list.slice(i, i + 200);
      const { data } = await supabase.from('media_source_meta').select('source_id, alt_titles')
        .eq('source', source).in('source_id', chunk.map((r) => r.source_id!));
      const alts = new Map((data ?? []).map((m) => [m.source_id as string, (m.alt_titles as string[] | null) ?? null]));
      for (const r of chunk) r.alt_titles = alts.get(r.source_id!) ?? null;
    }
  }
  // A title merged into one of these (migration 34) is another name for it: the reader may still use it.
  const also = mergedNames(await mergedRowsOf(userId));
  for (const r of rows) {
    const names = also.get(r.id);
    if (names?.length) r.alt_titles = [...(r.alt_titles ?? []), ...names];
  }
  return rows;
}

/** His merged-away rows (a small read; none on an error, and then nothing is followed). */
const mergedRowsOf = (userId: string): Promise<MergedRow[]> => loadMergedRows(userId).catch(() => []);

/** Map entries on a merged-away row follow merged_into to the row he kept (pure). */
export function followMerged(map: PlanImportMapRow[], rows: readonly MergedRow[]): PlanImportMapRow[] {
  const to = mergedTargets(rows);
  return to.size ? map.map((m) => (to.has(m.media_id) ? { ...m, media_id: to.get(m.media_id)! } : m)) : map;
}

/** His media_import_map rows for this reader app. */
export async function loadImportMap(): Promise<PlanImportMapRow[]> {
  const out: PlanImportMapRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('media_import_map' as never)
      .select('origin_key, media_id, reader_cover').eq('origin', 'tachimanga').order('origin_key').range(from, from + PAGE - 1);
    if (error) throw error;
    const page = (data ?? []) as unknown as PlanImportMapRow[];
    out.push(...page);
    if (page.length < PAGE) break;
  }
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  // An entry on a title he merged away updates the title he kept, instead of the import adding it again.
  return userId ? followMerged(out, await mergedRowsOf(userId)) : out;
}

// ---- device-only category mapping ----------------------------------------------
const CATEGORY_MAP_KEY = 'mediaImportCategoryMap:v1';

/** The remembered mapping (every category missing from it means "Don't change status"). */
export function readCategoryMap(): CategoryMap {
  try {
    const raw = localStorage.getItem(CATEGORY_MAP_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed as CategoryMap : {};
  } catch {
    return {};
  }
}

export function saveCategoryMap(map: CategoryMap): void {
  try {
    // Only real choices are kept; 'keep' is the default and needs no entry.
    const slim = Object.fromEntries(Object.entries(map).filter(([, v]) => v !== 'keep'));
    localStorage.setItem(CATEGORY_MAP_KEY, JSON.stringify(slim));
  } catch {
    // Private mode / quota: the mapping just isn't remembered.
  }
}

// ---- the planner (backend's BE4c) ---------------------------------------------------
export type Planner = (
  titles: ReaderTitle[],
  rows: PlanTrackerRow[],
  map: PlanImportMapRow[],
  opts: PlanOptions,
) => ImportPlan;

/**
 * The planner (pure), loaded with the dialog. Null only if its chunk fails to
 * load: the dialog then says so plainly, and nothing is changed.
 */
export async function loadPlanner(): Promise<Planner | null> {
  try {
    const { planImport } = await import('@/lib/tachimanga/plan');
    return planImport;
  } catch {
    return null;
  }
}

// ---- the full-export gate (backend's src/lib/full-export.ts, BE5) -------------------
export interface FullExport {
  run: () => Promise<{ failed: string[]; skipped: string[]; fileName: string }>;
  doneThisSession: () => boolean;
}

/**
 * The in-app full export that gates Approve (the same one Settings → Data runs).
 * Null only if its chunk fails to load: Approve then stays disabled.
 */
export async function loadFullExport(): Promise<FullExport | null> {
  try {
    const m = await import('@/lib/full-export');
    return { run: m.runFullExport, doneThisSession: m.hasFullExportThisSession };
  } catch {
    return null;
  }
}

// ---- the weekly path: shelf rules and tie answers (device-only) ----------------------
// Shelf NAMES are private: these live in this browser's localStorage only.
// The old category → status map above stays as it is for the old dialog; the
// weekly path doesn't set status from shelves.
const SHELF_RULES_KEY = 'mediaImportShelfRules:v1';
const TIE_MEMORY_KEY = 'mediaImportTies:v1';

const readJson = (key: string): Record<string, unknown> => {
  try {
    const raw = localStorage.getItem(key);
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};
const writeJson = (key: string, v: Record<string, unknown>) => {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode / quota: not remembered */ }
};

/** His shelf rules; malformed entries are dropped (the shelf falls back to its default). */
export function readShelfRules(): ShelfRules {
  const out: ShelfRules = {};
  for (const [k, v] of Object.entries(readJson(SHELF_RULES_KEY))) {
    const r = v as Partial<ShelfRule> & { category?: unknown; status?: unknown };
    // A shelf's status for its new titles rides along (it used to be dropped here).
    const status = typeof r?.status === 'string' && (SHELF_STATUSES as readonly string[]).includes(r.status) ? { status: r.status as ShelfStatus } : {};
    if (r?.kind === 'never') out[k] = { kind: 'never' };
    else if (r?.kind === 'list') out[k] = { kind: 'list', ...status };
    else if (r?.kind === 'category' && typeof r.category === 'string' && r.category) out[k] = { kind: 'category', category: r.category, ...status };
  }
  return out;
}

/** Merge these rules into the remembered ones (shelves not mentioned keep theirs). */
export function saveShelfRules(rules: ShelfRules): void {
  writeJson(SHELF_RULES_KEY, { ...readShelfRules(), ...rules });
}

export function readTieMemory(): TieMemory {
  const out: TieMemory = {};
  for (const [k, v] of Object.entries(readJson(TIE_MEMORY_KEY))) if (v === 'new' || v === 'skip') out[k] = v;
  return out;
}

/** Remember tie answers (origin_key → new | skip). Keys are hashes; no title is stored. */
export function rememberTies(answers: TieMemory): void {
  if (Object.keys(answers).length) writeJson(TIE_MEMORY_KEY, { ...readTieMemory(), ...answers });
}
