// DEV ONLY (never in a production build: main.tsx loads it under import.meta.env.DEV).
// The one-time link review and outside-cover move (owner direction 2026-12-20: one-time
// clean-ups run from the backend, not as permanent buttons). It runs in a signed-in
// localhost tab as him, so RLS, the edge allow-list and copy-first covers behave exactly
// as in the app, through the app's own writers:
//
//   reviewDryRun(list)          reads only: what would change, what's skipped and why
//   reviewApply(list, confirm)  ONE journal batch (kind 'link'), chunks of 5, each row
//                               compare-and-swapped on what the auditor read; a chunk
//                               that can't be journaled is put back and the run stops.
//                               Undo = "Undo last bulk change" (undoBatch).
//   coversDryRun(ids) / coversApply(ids, confirm)   outside covers → his storage (setCovers,
//                               journaled 'cover'; a pinned cover stays pinned: same picture).
//   coverPassDryRun(relinked) / coverPassApply(relinked, confirm)   linked titles with a guessed
//                               cover get their linked work's cover (pinned never), one batch.
//
// `confirm` must be the exact phrase the dry run printed, so nothing runs by accident.
import { supabase } from '@/integrations/supabase/client';
import { fetchAllRows } from '@/lib/fetch-all';
import { holdReload } from '@/lib/app-update';
import { hasFullExportThisSession, runFullExport } from '@/lib/full-export';
import { journalReachable, newBatchId, restoreEntries, writeJournal, type JournalEntry } from '@/lib/media-bulk';
import { linkEntry, readLinkRows, readSourceMetaBatch, type TrackerLinkRow } from '@/lib/media-link';
import { fetchSourceDetail, type Candidate, type MediaSource, type SourceDetail, type TrackerType } from '@/lib/media-sources';
import { SOURCE_TRAFFIC_LOCK } from '@/lib/media-resolve';
import { copyCovers, setCovers, sourceCoverUrl } from '@/lib/media-cover';
import { isOffHost } from '@/lib/cover-move';
import { coverVerdict, type CoverOrigin } from '@/lib/cover-medium';
import {
  journalFor, planReview, planSummary, RELEASE_FIELDS,
  type ReviewItem, type ReviewPlan, type ReviewRow, type ReviewStep,
} from '@/components/media/link/review-plan';

const CHUNK = 5;
const PACE_MS = 2500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wk = (w: { source: string; source_id: string }) => `${w.source}:${w.source_id}`;

async function uid(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  const id = session?.user?.id;
  if (!id) throw new Error('Not signed in');
  return id;
}

async function readAll(userId: string): Promise<ReviewRow[]> {
  return fetchAllRows<ReviewRow>(() => supabase.from('media_tracker')
    .select('id, title, type, link_status, source, source_id').eq('user_id', userId).order('id') as never);
}

/** The details each target needs (its cover): stored source meta first; the edge only for what's missing. */
async function storedDetails(steps: ReviewStep[]): Promise<{ have: Map<string, SourceDetail>; missing: Array<{ source: string; source_id: string }> }> {
  const targets = [...new Map(steps.filter((s) => s.target).map((s) => [wk(s.target!), s.target!])).values()];
  const have = await readSourceMetaBatch(targets.map((t) => ({ source: t.source as MediaSource, source_id: t.source_id })));
  // MangaDex art is copy-only (cover_copy_from, not stored in meta): ask the edge for it.
  const missing = targets.filter((t) => { const d = have.get(wk(t)); return !d || (!d.cover && t.source === 'mangadex'); });
  return { have, missing };
}

async function plan(list: ReviewItem[]): Promise<{ userId: string; p: ReviewPlan; rows: Map<number, TrackerLinkRow> }> {
  const userId = await uid();
  const all = await readAll(userId);
  const p = planReview(list, new Map(all.map((r) => [r.id, r])), all);
  const rows = await readLinkRows(p.steps.map((s) => s.row.id));
  return { userId, p, rows };
}

const phrase = (n: number) => `APPLY ${n} LINK CHANGES`;

export async function reviewDryRun(list: ReviewItem[]) {
  const { p } = await plan(list);
  const { missing } = await storedDetails(p.steps);
  const out = {
    summary: planSummary(p),
    detailsToFetch: missing.length,
    held: p.skipped.filter((s) => s.reason === 'held').map((s) => ({ id: s.id, heldBy: s.heldBy })),
    changedSince: p.skipped.filter((s) => s.reason === 'changed').map((s) => s.id),
    backupThisSession: hasFullExportThisSession(),
    journalReachable: await journalReachable(),
    confirm: phrase(p.steps.length),
  };
  console.info('[link review] dry run', out);
  return out;
}

export interface ReviewApplyOutcome {
  batchId: string;
  linked: number; relinked: number; unlinked: number;
  skipped: number; failed: number; notPutBack: number;
  stoppedEarly: boolean;
  skippedIds: number[]; failedIds: number[];
}

export async function reviewApply(list: ReviewItem[], confirm: string): Promise<ReviewApplyOutcome> {
  const { userId, p, rows } = await plan(list);
  if (confirm !== phrase(p.steps.length)) throw new Error(`Confirm with "${phrase(p.steps.length)}" (the plan changed, or the phrase is wrong). Run reviewDryRun again.`);
  if (!hasFullExportThisSession()) throw new Error('Run backup() first: one complete full export in this tab within the hour.');
  if (!(await journalReachable())) throw new Error('The undo journal is unreachable: nothing applied.');

  holdReload('link-review', true);
  try {
    // Details for every target before any write (the edge only for the few not stored), under the
    // source lock and paced like every other source loop.
    const { have, missing } = await storedDetails(p.steps);
    const fetchMissing = async () => {
      for (let i = 0; i < missing.length; i++) {
        if (i) await sleep(PACE_MS);
        const t = missing[i];
        const step = p.steps.find((s) => s.target && wk(s.target) === wk(t))!;
        const d = await fetchSourceDetail(t.source as MediaSource, t.source_id, (step.row.type || 'Manga') as TrackerType).catch(() => null);
        if (d) have.set(wk(t), d);
      }
    };
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (missing.length) await (locks ? locks.request(SOURCE_TRAFFIC_LOCK, { steal: true }, fetchMissing) : fetchMissing());

    const out: ReviewApplyOutcome = { batchId: newBatchId(), linked: 0, relinked: 0, unlinked: 0, skipped: 0, failed: 0, notPutBack: 0, stoppedEarly: false, skippedIds: [], failedIds: [] };
    type Done = { entry: JournalEntry; kind: ReviewStep['kind'] } | 'skipped' | 'failed';

    const one = async (s: ReviewStep): Promise<Done> => {
      const before = rows.get(s.row.id);
      if (!before) return 'skipped';
      const was = before as unknown as Record<string, unknown>;
      let released = false;
      const putBack = async () => {
        if (!released) return;
        const back: Record<string, unknown> = {};
        for (const k of Object.keys(RELEASE_FIELDS)) back[k] = was[k] ?? null;
        await supabase.from('media_tracker').update(back as never).eq('id', s.row.id).eq('user_id', userId)
          .neq('link_status', 'linked').select('id');
      };
      try {
        // 1. Let go of the wrong work, only while the row still holds exactly it.
        if (s.kind !== 'link') {
          const { data, error } = await supabase.from('media_tracker').update(RELEASE_FIELDS as never)
            .eq('id', s.row.id).eq('user_id', userId).eq('title', before.title)
            .eq('link_status', 'linked').eq('source', s.item.current!.source).eq('source_id', s.item.current!.source_id)
            .select('id');
          if (error) return 'failed';
          if (!data?.length) return 'skipped';
          released = true;
        }
        let final: Record<string, unknown> = s.kind === 'link' ? {} : { ...RELEASE_FIELDS };
        // 2. Take the right one (linkEntry: the one linker, its cover rules, copy-first), guarded.
        if (s.target) {
          const d = have.get(wk(s.target));
          const candidate = ({ ...(d ?? {}), source: s.target.source, source_id: s.target.source_id, title: d?.title ?? s.item.proposed?.title ?? before.title }) as unknown as Candidate;
          const afterRelease = released ? ({ ...before, ...RELEASE_FIELDS } as TrackerLinkRow) : before;
          const res = await linkEntry(s.row.id, candidate, {
            fromProposal: true,
            before: afterRelease,
            // A cover the wrong link brought (origin 'source', unpinned) is the wrong work's: the right work's replaces it.
            useNewCover: s.kind === 'relink' && before.cover_origin === 'source',
            expect: {
              title: before.title, type: before.type, link_status: afterRelease.link_status,
              cover_pinned: !!before.cover_pinned, cover_image: before.cover_image ?? null,
            },
          });
          if (res.ok === false) { await putBack(); return res.reason === 'changed' ? 'skipped' : 'failed'; }
          final = { ...final, ...res.written };
        }
        const j = journalFor(was, final);
        if (!j) { await putBack(); return 'skipped'; }
        return { entry: { media_id: s.row.id, op: 'update', before: j.before, after: j.after }, kind: s.kind };
      } catch (e) {
        console.error('[link review] one row failed:', s.row.id, e);
        await putBack().catch(() => null);
        return 'failed';
      }
    };

    for (let i = 0; i < p.steps.length; i += CHUNK) {
      const part = p.steps.slice(i, i + CHUNK);
      const results: Done[] = [];
      for (const s of part) results.push(await one(s));
      const entries: JournalEntry[] = [];
      results.forEach((r, k) => {
        const id = part[k].row.id;
        if (r === 'skipped') { out.skipped += 1; out.skippedIds.push(id); }
        else if (r === 'failed') { out.failed += 1; out.failedIds.push(id); }
        else entries.push(r.entry);
      });
      if (!entries.length) continue;
      try {
        await writeJournal(out.batchId, 'link', entries);
      } catch (e) {
        console.error('[link review] journal failed; putting this chunk back and stopping:', e);
        const back = await restoreEntries(entries, 'link', userId);
        out.failed += entries.length;
        out.notPutBack += back.failed + back.skipped;
        out.stoppedEarly = true;
        break;
      }
      results.forEach((r) => {
        if (typeof r === 'string') return;
        if (r.kind === 'link') out.linked += 1; else if (r.kind === 'relink') out.relinked += 1; else out.unlinked += 1;
      });
      // A linked row's proposal is decided (only once its Undo exists), as Approve does.
      const linkedIds = results.flatMap((r, k) => (typeof r !== 'string' && r.kind !== 'unlink' ? [part[k].row.id] : []));
      if (linkedIds.length) {
        await supabase.from('media_link_proposals' as never)
          .update({ decision: 'linked', decided_at: new Date().toISOString() } as never).in('media_id', linkedIds);
      }
      console.info(`[link review] ${Math.min(i + CHUNK, p.steps.length)} / ${p.steps.length}`);
    }
    console.info('[link review] done', out);
    return out;
  } finally {
    holdReload('link-review', false);
  }
}

// ---------------------------------------------------------------------------
// Outside covers → his storage (the same picture; pinned stays pinned)
// ---------------------------------------------------------------------------

interface CoverRowLite { id: number; title: string; cover_image: string | null; cover_origin: string | null; cover_pinned: boolean | null }

async function coverRows(ids: number[]): Promise<CoverRowLite[]> {
  const userId = await uid();
  const { data, error } = await supabase.from('media_tracker').select('id, title, cover_image, cover_origin, cover_pinned')
    .eq('user_id', userId).in('id', ids);
  if (error) throw error;
  return (data ?? []) as CoverRowLite[];
}

const coverPhrase = (n: number) => `MOVE ${n} COVERS`;

export async function coversDryRun(ids: number[]) {
  const rows = await coverRows(ids);
  const todo = rows.filter((r) => isOffHost(r.cover_image));
  const out = {
    move: todo.map((r) => ({ id: r.id, pinned: !!r.cover_pinned, host: new URL(r.cover_image!).hostname })),
    notOutside: rows.filter((r) => !isOffHost(r.cover_image)).map((r) => r.id),
    notFound: ids.filter((id) => !rows.some((r) => r.id === id)),
    confirm: coverPhrase(todo.length),
  };
  console.info('[covers] dry run', out);
  return out;
}

export async function coversApply(ids: number[], confirm: string) {
  const rows = (await coverRows(ids)).filter((r) => isOffHost(r.cover_image));
  if (confirm !== coverPhrase(rows.length)) throw new Error(`Confirm with "${coverPhrase(rows.length)}". Run coversDryRun again.`);
  holdReload('cover-move-dev', true);
  try {
    const got = await copyCovers(rows.map((r) => ({ mediaId: r.id, url: r.cover_image! })));
    const changes = rows.flatMap((r, k) => (got[k]?.url ? [{ id: r.id, url: got[k].url!, origin: (r.cover_origin ?? null) as CoverOrigin, expect: r.cover_image, pinned: !!r.cover_pinned }] : []));
    const failed = rows.flatMap((r, k) => (got[k]?.url ? [] : [{ id: r.id, reason: (got[k] as { reason?: string } | undefined)?.reason ?? 'unknown' }]));
    // One batch: the unpinned ones as setCovers always writes them, the pinned one(s) with keepPin.
    const batchId = newBatchId();
    const free = changes.filter((c) => !c.pinned);
    const pinned = changes.filter((c) => c.pinned);
    const a = free.length ? await setCovers(free, { batchId }) : null;
    const b = pinned.length ? await setCovers(pinned, { batchId, keepPin: true }) : null;
    const out = { batchId, written: [...(a?.written ?? []), ...(b?.written ?? [])], skipped: { ...(a?.skipped ?? {}), ...(b?.skipped ?? {}) }, copyFailed: failed };
    console.info('[covers] done', out);
    return out;
  } finally {
    holdReload('cover-move-dev', false);
  }
}

// ---------------------------------------------------------------------------
// The cover pass (his yes, 2026-12-20): linked titles whose cover was a guess (no
// cover_origin), plus the titles the link review relinked, get their linked work's
// cover. Pinned covers are never touched. Copy-first (copyCovers, 10 per edge call),
// written by setCovers (compare-and-swap on the cover he had, journaled in chunks of
// 5) under ONE batch id, so "Undo last bulk change" takes the whole pass back. Every
// new copy gets its 400 px thumbnail from the page's thumbnail queue.
// ---------------------------------------------------------------------------

interface PassRow {
  id: number; title: string; type: string | null; cover_image: string | null; cover_origin: string | null;
  cover_pinned: boolean | null; source: string | null; source_id: string | null;
}

async function passPlan(relinked: number[]) {
  const userId = await uid();
  const rows = await fetchAllRows<PassRow>(() => supabase.from('media_tracker')
    .select('id, title, type, cover_image, cover_origin, cover_pinned, source, source_id')
    .eq('user_id', userId).eq('link_status', 'linked').order('id') as never);
  const extra = new Set(relinked);
  const linked = rows.filter((r) => r.source && r.source_id);
  const pinned = linked.filter((r) => r.cover_pinned && (r.cover_origin == null || extra.has(r.id)));
  const scope = linked.filter((r) => !r.cover_pinned && (r.cover_origin == null || extra.has(r.id)));
  const meta = await readSourceMetaBatch(scope.map((r) => ({ source: r.source as MediaSource, source_id: r.source_id! })));
  const todo: Array<{ row: PassRow; url: string }> = [];
  let noCover = 0, wrongMedium = 0, already = 0;
  for (const r of scope) {
    const url = sourceCoverUrl(meta.get(`${r.source}:${r.source_id}`));
    if (!url) { noCover += 1; continue; }
    if (coverVerdict(url, r.type, 'source') === 'wrong-medium') { wrongMedium += 1; continue; }
    if (r.cover_image === url) { already += 1; continue; }
    todo.push({ row: r, url });
  }
  return { todo, counts: { inScope: scope.length, willCopy: todo.length, sourceHasNoCover: noCover, wrongMedium, alreadyThatCover: already, pinnedSkipped: pinned.length } };
}

const passPhrase = (n: number) => `GIVE ${n} COVERS`;

export async function coverPassDryRun(relinked: number[] = []) {
  const { counts } = await passPlan(relinked);
  const out = { ...counts, confirm: passPhrase(counts.willCopy) };
  console.info('[cover pass] dry run', out);
  return out;
}

export async function coverPassApply(relinked: number[], confirm: string) {
  const t0 = Date.now();
  const { todo } = await passPlan(relinked);
  if (confirm !== passPhrase(todo.length)) throw new Error(`Confirm with "${passPhrase(todo.length)}". Run coverPassDryRun again.`);
  holdReload('cover-pass-dev', true);
  const batchId = newBatchId();
  const out = { batchId, written: 0, unchanged: 0, skipped: {} as Record<string, number>, copyFailed: {} as Record<string, number>, stopped: null as string | null, seconds: 0 };
  try {
    for (let i = 0; i < todo.length; i += 10) {
      const step = todo.slice(i, i + 10);
      const got = await copyCovers(step.map((t) => ({ mediaId: t.row.id, url: t.url })));
      const changes = step.flatMap((t, k) => (got[k]?.url ? [{ id: t.row.id, url: got[k].url!, origin: 'source' as CoverOrigin, expect: t.row.cover_image }] : []));
      step.forEach((_, k) => { const g = got[k]; if (!g?.url) { const why = (g as { reason?: string } | undefined)?.reason ?? 'unknown'; out.copyFailed[why] = (out.copyFailed[why] ?? 0) + 1; } });
      if (Object.keys(out.copyFailed).some((r) => r === 'not_enabled' || r === 'unavailable')) { out.stopped = 'copying unavailable'; break; }
      if (changes.length) {
        try {
          const r = await setCovers(changes, { batchId, kind: 'cover' });
          out.written += r.written.length;
          out.unchanged += r.unchanged.length;
          for (const why of Object.values(r.skipped)) out.skipped[why] = (out.skipped[why] ?? 0) + 1;
        } catch (e) {
          out.stopped = e instanceof Error ? e.message : 'journal failed';
          break;
        }
      }
      if ((i / 10) % 10 === 0) console.info(`[cover pass] ${Math.min(i + 10, todo.length)} / ${todo.length}`);
    }
    // The thumbnails the copies queued: wait until the page has made and posted them all.
    const { thumbsPending } = await import('@/lib/cover-thumb-make');
    for (let w = 0; thumbsPending() && w < 30 * 60; w++) await sleep(1000);
    out.seconds = Math.round((Date.now() - t0) / 1000);
    console.info('[cover pass] done', out);
    return out;
  } finally {
    holdReload('cover-pass-dev', false);
  }
}

/** One complete full export in this tab (the gate reviewApply checks). */
export const backup = () => runFullExport();
