// "Edit details…" on the wall (C1): the fields that are his and have no writer
// of their own: title, rating, platform, resume link. Progress, status, category
// and cover each keep their own guarded writer, so this form never touches them.
// PURE; Vitest-covered.

import { cleanResumeUrl } from '@/components/media/types';

export interface DetailsRow {
  title: string;
  rating: number | null;
  platform: string | null;
  resume_url: string | null;
}

/** What the inputs hold (strings, as typed). */
export interface DetailsForm {
  title: string;
  rating: string;
  platform: string;
  resume_url: string;
}

export const PLATFORM_MAX = 60;
export const TITLE_MAX = 300;

export const detailsFormOf = (row: DetailsRow): DetailsForm => ({
  title: row.title ?? '',
  rating: row.rating == null ? '' : String(row.rating),
  platform: row.platform ?? '',
  resume_url: row.resume_url ?? '',
});

export type DetailsCheck =
  | { ok: true; patch: Partial<DetailsRow> }
  | { ok: false; field: keyof DetailsForm; message: string };

/**
 * The columns to write: only the ones that changed, normalised (trimmed, empty
 * = none). A bad value says which field and why, in his words.
 */
export function detailsPatch(row: DetailsRow, form: DetailsForm): DetailsCheck {
  const title = form.title.trim();
  if (!title) return { ok: false, field: 'title', message: 'A title can’t be empty.' };
  if (title.length > TITLE_MAX) return { ok: false, field: 'title', message: `Keep the title under ${TITLE_MAX} characters.` };

  const r = form.rating.trim();
  let rating: number | null = null;
  if (r) {
    const n = Number(r);
    if (!Number.isInteger(n) || n < 1 || n > 10) return { ok: false, field: 'rating', message: 'A rating is a whole number from 1 to 10.' };
    rating = n;
  }

  const platform = form.platform.trim().slice(0, PLATFORM_MAX) || null;

  const rawUrl = form.resume_url.trim();
  const resume_url = cleanResumeUrl(rawUrl);
  if (rawUrl && !resume_url) return { ok: false, field: 'resume_url', message: 'A resume link must be a full http:// or https:// address.' };

  const next: DetailsRow = { title, rating, platform, resume_url };
  const patch: Partial<DetailsRow> = {};
  for (const k of Object.keys(next) as Array<keyof DetailsRow>) {
    if ((next[k] ?? null) !== (row[k] ?? null)) (patch as Record<string, unknown>)[k] = next[k];
  }
  return { ok: true, patch };
}

/** The form differs from the row (unsaved edits: hold the app's self-update). */
export const detailsDirty = (row: DetailsRow, form: DetailsForm): boolean => {
  const f = detailsFormOf(row);
  return f.title !== form.title || f.rating !== form.rating.trim() || f.platform !== form.platform || f.resume_url !== form.resume_url;
};

/** Tag ids changed (order doesn't matter). */
export const tagsChanged = (before: readonly number[], after: readonly number[]): boolean =>
  before.length !== after.length || [...before].sort((a, b) => a - b).some((id, i) => id !== [...after].sort((a, b) => a - b)[i]);
