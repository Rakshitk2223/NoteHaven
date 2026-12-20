/**
 * "More like this" (pure; no Supabase import). Picked 2026-12-20 (Figma "Media · B airing · F more
 * like this", S): a row of up to 6 recommendations at the end of the title sheet, after History.
 * The edge's action=related answers for an AniList or MangaUpdates link (adult works dropped
 * there); here anything already in his library is dropped, and a tap opens Add with the title.
 */
import { normalizeTitle } from '@/lib/title-match';

export type RelatedSource = 'anilist' | 'mangaupdates';
export type RelatedState = 'ok' | 'empty' | 'rate_limited' | 'unavailable';

export interface RelatedItem {
  source: RelatedSource;
  id: string;
  title: string;
  kind: 'anime' | 'comic' | 'novel';
  format: string | null;
  country: string | null;
  year: number | null;
  cover: string | null;
}

export interface RelatedAnswer { state: RelatedState; items: RelatedItem[]; retry_after?: number }

export const RELATED_SHOWN = 6;
/** The sheet must show the same title this long before the row asks (stepping through Up next asks nothing). */
export const RELATED_SETTLE_MS = 700;

export const RELATED_SOURCE_NAME: Record<RelatedSource, string> = { anilist: 'AniList', mangaupdates: 'MangaUpdates' };

const ID_RE: Record<RelatedSource, RegExp> = { anilist: /^\d{1,10}$/, mangaupdates: /^\d{1,20}$/ };

export interface RelatedLibRow {
  title?: string | null;
  link_status?: string | null;
  source?: string | null;
  source_id?: string | null;
  structure_source?: string | null;
  structure_id?: string | null;
}

/** The work to ask about: his title's own AniList or MangaUpdates link, else null (no row). */
export function relatedTarget(item: RelatedLibRow | null | undefined): { source: RelatedSource; id: string } | null {
  if (!item || item.link_status !== 'linked') return null;
  const source = item.source as RelatedSource;
  const id = (item.source_id ?? '').trim();
  return source in ID_RE && ID_RE[source].test(id) ? { source, id } : null;
}

/** The edge's answer, checked field by field (third-party text). Null when it isn't one. */
export function parseRelated(data: unknown): RelatedAnswer | null {
  const d = data as { state?: unknown; items?: unknown; retry_after?: unknown } | null;
  if (!d || typeof d !== 'object' || !['ok', 'empty', 'rate_limited', 'unavailable'].includes(d.state as string)) return null;
  const items: RelatedItem[] = [];
  for (const r of Array.isArray(d.items) ? d.items as Array<Record<string, unknown>> : []) {
    const source = r?.source as RelatedSource;
    const id = typeof r?.id === 'string' ? r.id : '';
    const title = typeof r?.title === 'string' ? r.title.trim().slice(0, 200) : '';
    if (!(source in ID_RE) || !ID_RE[source].test(id) || !title) continue;
    const kind = r.kind === 'anime' || r.kind === 'novel' ? r.kind : 'comic';
    const cover = typeof r.cover === 'string' && /^https:\/\//.test(r.cover) ? r.cover : null;
    items.push({
      source, id, title, kind,
      format: typeof r.format === 'string' ? r.format.slice(0, 40) : null,
      country: typeof r.country === 'string' ? r.country.slice(0, 4) : null,
      year: typeof r.year === 'number' && Number.isInteger(r.year) ? r.year : null,
      cover,
    });
  }
  const ra = typeof d.retry_after === 'number' && d.retry_after > 0 ? d.retry_after : undefined;
  return { state: d.state as RelatedState, items, ...(ra ? { retry_after: ra } : {}) };
}

/** Drop what he already has (same work by link, or the same title), keep the source's order, take 6. */
export function dropOwned(items: readonly RelatedItem[], library: readonly RelatedLibRow[], max = RELATED_SHOWN): RelatedItem[] {
  const keys = new Set<string>();
  const titles = new Set<string>();
  for (const r of library) {
    if (r.source && r.source_id) keys.add(`${r.source}:${r.source_id}`);
    if (r.structure_source && r.structure_id) keys.add(`${r.structure_source}:${r.structure_id}`);
    const t = normalizeTitle(r.title);
    if (t) titles.add(t);
  }
  return items.filter((i) => !keys.has(`${i.source}:${i.id}`) && !titles.has(normalizeTitle(i.title))).slice(0, max);
}

/** How long an answer stands before the sheet may ask again. */
export function relatedStaleMs(a: RelatedAnswer | null | undefined): number {
  if (!a) return 0;
  if (a.state === 'ok' || a.state === 'empty') return 24 * 3_600_000;
  if (a.state === 'rate_limited') return Math.max(a.retry_after ?? 60, 15) * 1000;
  return 5 * 60_000;
}

/** The small line under a pick: "Anime · 2024", "Manhwa", "Novel · 2019". */
export function relatedMeta(i: RelatedItem): string {
  const what = i.kind === 'anime' ? 'Anime' : i.format ?? (i.kind === 'novel' ? 'Novel' : 'Manga');
  return [what, i.year].filter(Boolean).join(' · ');
}

/**
 * The pacing behind the row: a value has to stay put for `ms` before it's handed on.
 * Stepping through Up next (A → B → C within a second) asks only about C.
 */
export function settler<T>(ms: number, onSettled: (v: T) => void,
  timers: { set: (f: () => void, ms: number) => unknown; clear: (t: unknown) => void } = {
    set: (f, n) => setTimeout(f, n), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
  }) {
  let t: unknown = null;
  return {
    push(v: T) { if (t != null) timers.clear(t); t = timers.set(() => { t = null; onSettled(v); }, ms); },
    cancel() { if (t != null) timers.clear(t); t = null; },
  };
}
