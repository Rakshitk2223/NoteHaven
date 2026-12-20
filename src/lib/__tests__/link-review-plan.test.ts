import { describe, it, expect } from 'vitest';
import { journalFor, planReview, planSummary, RELEASE_FIELDS, type ReviewItem, type ReviewRow } from '@/components/media/link/review-plan';

const row = (id: number, over: Partial<ReviewRow> = {}): ReviewRow => ({
  id, title: `[audit] Title ${id}`, type: 'Manhwa', link_status: 'unlinked', source: null, source_id: null, ...over,
});
const linked = (id: number, sid: string, over: Partial<ReviewRow> = {}) => row(id, { link_status: 'linked', source: 'anilist', source_id: sid, ...over });
const item = (r: ReviewRow, verdict: string, proposed: string | null, over: Partial<ReviewItem> = {}): ReviewItem => ({
  id: r.id, title: r.title, type: r.type,
  current: r.link_status === 'linked' ? { source: r.source!, source_id: r.source_id! } : null,
  verdict, proposed: proposed ? { source: 'anilist', source_id: proposed, title: 'x' } : null, ...over,
});
const map = (rows: ReviewRow[]) => new Map(rows.map((r) => [r.id, r]));

describe('the link review plan (one-time, his approved list)', () => {
  it('links, relinks and unlinks what the list says; right, unsure and nothing-to-do rows are left alone', () => {
    const rows = [row(1), linked(2, '20'), linked(3, '30'), linked(4, '40'), linked(5, '50'), row(6)];
    const p = planReview([
      item(rows[0], 'UNLINKED_MATCH', '100'),
      item(rows[1], 'WRONG_WORK', '200'),
      item(rows[2], 'WRONG_WORK', null),
      item(rows[3], 'RIGHT', '40'),
      item(rows[4], 'UNSURE', '500', { action: 'relink' }),
      item(rows[5], 'UNLINKED_MATCH', null),
    ], map(rows));
    expect(p.steps.map((s) => [s.row.id, s.kind])).toEqual([[1, 'link'], [2, 'relink'], [3, 'unlink']]);
    expect(planSummary(p)).toMatchObject({ link: 1, relink: 1, unlink: 1, 'skip:no-change': 2, 'skip:unsure': 1 });
  });

  it('a row renamed, retyped or relinked since the audit read it is skipped (compare-and-swap on the read)', () => {
    const rows = [row(1, { title: '[audit] Renamed' }), row(2, { type: 'Manhua' }), linked(3, '31'), row(4)];
    const items = [
      item(row(1), 'UNLINKED_MATCH', '100'),
      item(row(2), 'UNLINKED_MATCH', '101'),
      item(linked(3, '30'), 'WRONG_WORK', '102'),
      item(linked(4, '40'), 'WRONG_WORK', '103'), // he unlinked it since
    ];
    const p = planReview(items, map(rows));
    expect(p.steps).toEqual([]);
    expect(p.skipped.map((s) => s.reason)).toEqual(['changed', 'changed', 'changed', 'changed']);
    expect(planReview([item(row(9), 'UNLINKED_MATCH', '1')], map(rows)).skipped).toEqual([{ id: 9, reason: 'gone' }]);
  });

  it('one work, one title: a work another title keeps is a merge pair, not a link; a work the list frees is fair game', () => {
    // 2 holds 200 and keeps it → 1 can't take it. 4 holds 400 but the list moves it to 401 → 3 may take 400.
    const rows = [row(1), linked(2, '200'), row(3), linked(4, '400'), row(5), row(6)];
    const p = planReview([
      item(rows[0], 'UNLINKED_MATCH', '200'),
      item(rows[2], 'UNLINKED_MATCH', '400'),
      item(rows[3], 'WRONG_SEASON', '401'),
      item(rows[4], 'UNLINKED_MATCH', '600'),
      item(rows[5], 'UNLINKED_MATCH', '600'),
    ], map(rows));
    expect(p.steps.map((s) => [s.row.id, s.kind])).toEqual([[3, 'link'], [4, 'relink']]);
    expect(p.skipped).toEqual(expect.arrayContaining([
      { id: 1, reason: 'held', heldBy: 2 }, { id: 5, reason: 'same-target' }, { id: 6, reason: 'same-target' },
    ]));
  });

  it('one journal entry per row: from the row as read to what it ended as; the source numbers restore but are never guarded', () => {
    const before = { title: 't', source: 'anilist', source_id: '20', link_status: 'linked', linked_at: 'then', alt_ids: { mal: '1' },
      last_known_latest_chapter: 120, last_known_latest_season: 2, last_known_latest_episode: 12, latest_checked_at: 'c', latest_changed_at: null,
      cover_image: 'old', cover_origin: 'source', cover_pinned: false };
    const final = { ...RELEASE_FIELDS, source: 'anilist', source_id: '200', link_status: 'linked', linked_at: 'now', cover_image: 'new', cover_origin: 'source', cover_pinned: false };
    const j = journalFor(before, final)!;
    expect(j.after).toEqual({ source_id: '200', linked_at: 'now', alt_ids: null, last_known_latest_chapter: null, latest_checked_at: null, cover_image: 'new', cover_pinned: false });
    expect(j.before).toMatchObject({ source_id: '20', last_known_latest_season: 2, last_known_latest_episode: 12, cover_image: 'old', cover_pinned: false });
    expect('last_known_latest_season' in j.after).toBe(false);
    expect(journalFor({ source: 'a' }, { source: 'a' })).toBeNull();
  });
});
