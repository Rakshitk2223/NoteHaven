/**
 * Pure helpers for the Notes list (no Supabase import: tests load this directly).
 * Notebooks are the tags on his notes; the list groups into Pinned, Today, This week, Earlier.
 */

import { dateToYMD, parseYMD } from './date-utils';

export interface NoteLike {
  id: number;
  title: string;
  content: string;
  updated_at: string;
  is_pinned?: boolean;
  tags?: { id: number; name: string }[];
}

export interface NoteGroup<N> {
  key: 'pinned' | 'today' | 'week' | 'earlier';
  label: string;
  notes: N[];
}

const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'",
};

/** Stored note HTML → one line of plain text for a preview (rendered as text, never as HTML). */
export function htmlToPlain(html: string): string {
  if (!html) return '';
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|#39|#x27);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Stored note HTML → its non-empty text lines (block ends and <br> split lines). */
export function bodyLines(html: string): string[] {
  if (!html) return [];
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|blockquote|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|#39|#x27);/g, (m) => ENTITIES[m] ?? m)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** An empty title or the old default "New Note" counts as no title. */
export const isPlaceholderTitle = (title: string | null | undefined): boolean =>
  !title || !title.trim() || /^new note$/i.test(title.trim());

/**
 * What a list row shows. A real title is used as is. A placeholder title shows the
 * body's first line instead (`derived`), and the preview carries on from the next
 * line. Display only: his rows are never rewritten.
 */
export function rowText(note: { title: string; content: string }): { title: string | null; derived: boolean; preview: string } {
  const lines = bodyLines(note.content || '');
  if (!isPlaceholderTitle(note.title)) return { title: note.title, derived: false, preview: lines.join(' ') };
  if (lines.length === 0) return { title: null, derived: true, preview: '' };
  return { title: lines[0], derived: true, preview: lines.slice(1).join(' ') };
}

/** Word count of stored note HTML. */
export function wordCountOf(html: string): number {
  const text = htmlToPlain(html);
  return text ? text.split(' ').length : 0;
}

/**
 * Notebooks = tag names used on at least one note, most-used first, then by name.
 */
export function notebooksOf(notes: NoteLike[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const n of notes) for (const t of n.tags ?? []) counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Whole calendar days (his local time) from `iso` to `now`: 0 = today, 1 = yesterday. */
export function daysAgoLocal(iso: string, now: number = Date.now()): number {
  const day = (t: number) => parseYMD(dateToYMD(new Date(t))).getTime();
  return Math.round((day(now) - day(new Date(iso).getTime())) / 86_400_000);
}

/**
 * The date on a list row, matching its group: today → the time, this week → the
 * weekday, earlier → the day and month, plus the year when it isn't this year.
 */
export function noteDateLabel(iso: string, now: number = Date.now(), locale?: string): string {
  const d = new Date(iso);
  const ago = daysAgoLocal(iso, now);
  if (ago <= 0) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (ago < 7) return d.toLocaleDateString(locale, { weekday: 'short' });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(locale, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The list order: Inbox first, then pinned, then most recently edited. Pure; `inbox` defaults to the
 *  note titled exactly "Inbox". Shared by the page's read and the route warm-up, so both open the same note. */
export function orderNotes<N extends Pick<NoteLike, 'id' | 'title' | 'updated_at' | 'is_pinned'>>(
  notes: N[],
  inbox: N | undefined = notes.find((n) => (n.title || '') === 'Inbox'),
): N[] {
  const others = notes.filter((n) => n.id !== inbox?.id);
  others.sort((a, b) => {
    if (a.is_pinned && !b.is_pinned) return -1;
    if (b.is_pinned && !a.is_pinned) return 1;
    return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
  });
  return inbox ? [inbox, ...others] : others;
}

/**
 * Split notes into Pinned / Today / This week / Earlier (calendar days, his local time),
 * keeping the order they arrive in.
 * `stamp` gives the time a note is grouped by (the caller passes the time as loaded,
 * so a note being typed in doesn't hop between groups mid-sentence). Inbox counts as pinned.
 * Empty groups are dropped.
 */
export function groupNotes<N extends NoteLike>(
  notes: N[],
  stamp: (n: N) => string = (n) => n.updated_at,
  now: number = Date.now(),
): NoteGroup<N>[] {
  const pinned: N[] = [];
  const today: N[] = [];
  const week: N[] = [];
  const earlier: N[] = [];
  for (const n of notes) {
    if (n.is_pinned || n.title === 'Inbox') { pinned.push(n); continue; }
    const ago = daysAgoLocal(stamp(n), now);
    if (ago <= 0) today.push(n);
    else if (ago < 7) week.push(n);
    else earlier.push(n);
  }
  const groups: NoteGroup<N>[] = [
    { key: 'pinned', label: 'Pinned', notes: pinned },
    { key: 'today', label: 'Today', notes: today },
    { key: 'week', label: 'This week', notes: week },
    { key: 'earlier', label: 'Earlier', notes: earlier },
  ];
  return groups.filter((g) => g.notes.length > 0);
}

// localStorage: the last note he opened and the notebook chip he picked (this device only).
const LAST_KEY = 'notesLast:v1';
const NOTEBOOK_KEY = 'notesNotebook:v1';

export function readLastNote(): number | null {
  try {
    const v = Number(localStorage.getItem(LAST_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}
export function writeLastNote(id: number | null): void {
  try {
    if (id == null) localStorage.removeItem(LAST_KEY);
    else localStorage.setItem(LAST_KEY, String(id));
  } catch { /* storage blocked: the pick just isn't remembered */ }
}
export function readNotebook(): string | null {
  try { return localStorage.getItem(NOTEBOOK_KEY) || null; } catch { return null; }
}
export function writeNotebook(name: string | null): void {
  try {
    if (name == null) localStorage.removeItem(NOTEBOOK_KEY);
    else localStorage.setItem(NOTEBOOK_KEY, name);
  } catch { /* storage blocked */ }
}

/** Note colours (stored in `notes.background_color`); shown as a small dot. Data colours, not theme tokens. */
export const NOTE_COLOURS: { label: string; value: string | null; hex: string | null }[] = [
  { label: 'None', value: null, hex: null },
  { label: 'Yellow', value: 'yellow', hex: '#F59E0B' },
  { label: 'Green', value: 'green', hex: '#10B981' },
  { label: 'Blue', value: 'blue', hex: '#3B82F6' },
  { label: 'Purple', value: 'purple', hex: '#A855F7' },
  { label: 'Pink', value: 'pink', hex: '#EC4899' },
  { label: 'Red', value: 'red', hex: '#EF4444' },
  { label: 'Orange', value: 'orange', hex: '#F97316' },
  { label: 'Gray', value: 'gray', hex: '#6B7280' },
];
export const noteColourHex = (value: string | null | undefined): string | null =>
  NOTE_COLOURS.find((c) => c.value === value)?.hex ?? null;
