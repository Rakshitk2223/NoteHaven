// "Type where you are" (PURE: no React, no Supabase; Vitest-covered).
//
// Starting midway is his normal case, so the position is typed, not tapped
// there: a chapter, or a season and an episode (on a show with a watch order,
// the part he's on plus the episode). Never clamped to a source's total (a
// count below his number is "unknown", not a ceiling): only real numbers pass.
import type { ProgressPosition } from '@/lib/media-progress';

export type PositionMode = 'chapter' | 'episode';

export interface PositionForm {
  mode: PositionMode;
  chapter: string;
  season: string;
  episode: string;
}

type Pos = Partial<Record<keyof ProgressPosition, number | null>>;

/** The form prefilled with where he is now (blank when nothing is logged, so he types, not deletes). */
export function positionFormOf(mode: PositionMode, at: Pos): PositionForm {
  const n = (v: number | null | undefined) => (v != null && v > 0 ? String(v) : '');
  return { mode, chapter: n(at.current_chapter), season: String(Math.max(1, at.current_season ?? 1)), episode: n(at.current_episode) };
}

export const POSITION_MAX = 100_000;
const INT = /^\d+$/;
const DECIMAL = /^\d+(\.\d{1,2})?$/; // he may type 12.5; it's stored as 12 (the column is INTEGER, as the import floors)

export type PositionParse = { ok: true; patch: Partial<ProgressPosition> } | { ok: false; error: string };

/** What he typed → the patch for the one writer, or a plain reason it can't be saved. */
export function parsePosition(f: PositionForm): PositionParse {
  if (f.mode === 'chapter') {
    const c = f.chapter.trim();
    if (!c) return { ok: false, error: 'Type the chapter you’re on.' };
    if (!DECIMAL.test(c) || Number(c) > POSITION_MAX) return { ok: false, error: 'A chapter is a number, like 42 or 42.5.' };
    return { ok: true, patch: { current_chapter: Math.floor(Number(c)) } };
  }
  const s = f.season.trim();
  const e = f.episode.trim();
  if (!INT.test(s) || Number(s) < 1 || Number(s) > 999) return { ok: false, error: 'A season is a whole number from 1.' };
  // A blank episode is "this season, not started" (0).
  if (e && (!INT.test(e) || Number(e) > POSITION_MAX)) return { ok: false, error: 'An episode is a whole number.' };
  return { ok: true, patch: { current_season: Number(s), current_episode: e ? Number(e) : 0 } };
}

/** True when the patch changes nothing (Save just closes, no write, no toast). */
export function samePosition(at: Pos, patch: Partial<ProgressPosition>): boolean {
  return (Object.keys(patch) as Array<keyof ProgressPosition>).every((k) => (at[k] ?? 0) === (patch[k] ?? 0));
}

/**
 * A typed number that's very likely a slip: ten times or more past where he is, and
 * past what the source lists (when known). The classic: the field held "60", he
 * typed 65 after it, and got 6065. Returns the likely meant number (what he typed
 * after the old one), or null for "just ask". Null result = nothing odd (pure).
 */
export function jumpCheck(at: Pos, patch: Partial<ProgressPosition>, latest: number | null | undefined): { suggest: number | null } | null {
  const field = patch.current_chapter !== undefined ? 'current_chapter' : 'current_episode';
  const typed = patch[field];
  if (typed == null) return null;
  // An episode in another season isn't a jump along this one.
  if (field === 'current_episode' && (patch.current_season ?? at.current_season ?? 1) !== (at.current_season ?? 1)) return null;
  const cur = at[field] ?? 0;
  if (cur < 5 || typed < cur * 10) return null;
  if (latest != null && latest > 0 && typed <= latest * 1.2) return null;
  const s = String(typed), c = String(cur);
  const rest = s.startsWith(c) && s.length > c.length ? Number(s.slice(c.length)) : NaN;
  return { suggest: Number.isFinite(rest) && rest > 0 ? rest : null };
}
