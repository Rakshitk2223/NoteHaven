import { describe, it, expect } from 'vitest';
import { htmlToPlain, wordCountOf, notebooksOf, groupNotes, orderNotes, bodyLines, rowText, isPlaceholderTitle, daysAgoLocal, noteDateLabel } from '../notes-view';

const NOW = new Date('2026-12-19T12:00:00Z').getTime();
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const note = (id: number, extra: Partial<{ title: string; content: string; updated_at: string; is_pinned: boolean; tags: { id: number; name: string }[] }> = {}) => ({
  id, title: `Note ${id}`, content: '', updated_at: daysAgo(1), ...extra,
});

describe('htmlToPlain', () => {
  it('strips tags, decodes the common entities and collapses space', () => {
    expect(htmlToPlain('<p>Fish &amp; chips</p><ul><li>a&nbsp;b</li></ul>')).toBe('Fish & chips a b');
  });
  it('drops script and style bodies', () => {
    expect(htmlToPlain('<style>p{}</style><p>x</p><script>alert(1)</script>')).toBe('x');
  });
  it('keeps escaped markup as text', () => {
    expect(htmlToPlain('<p>&lt;b&gt;</p>')).toBe('<b>');
  });
});

describe('wordCountOf', () => {
  it('counts words across blocks and is 0 for empty', () => {
    expect(wordCountOf('<p>one two</p><p>three</p>')).toBe(3);
    expect(wordCountOf('<p></p>')).toBe(0);
  });
});

describe('notebooksOf', () => {
  it('lists tags used on notes, most used first, ties by name', () => {
    const books = notebooksOf([
      note(1, { tags: [{ id: 1, name: 'Work' }, { id: 2, name: 'Home' }] }),
      note(2, { tags: [{ id: 1, name: 'Work' }] }),
      note(3, { tags: [{ id: 3, name: 'Alpha' }] }),
    ]);
    expect(books.map((b) => b.name)).toEqual(['Work', 'Alpha', 'Home']);
    expect(books[0].count).toBe(2);
  });
});

describe('groupNotes', () => {
  it('groups pinned (and Inbox), this week and earlier, in arrival order, dropping empty groups', () => {
    const groups = groupNotes([
      note(1, { title: 'Inbox', updated_at: daysAgo(30) }),
      note(2, { is_pinned: true }),
      note(3, { updated_at: daysAgo(2) }),
      note(4, { updated_at: daysAgo(10) }),
      note(5, { updated_at: daysAgo(6) }),
    ], undefined, NOW);
    expect(groups.map((g) => [g.key, g.notes.map((n) => n.id)])).toEqual([
      ['pinned', [1, 2]],
      ['week', [3, 5]],
      ['earlier', [4]],
    ]);
    expect(groupNotes([note(9, { updated_at: daysAgo(1) })], undefined, NOW).map((g) => g.key)).toEqual(['week']);
  });
  it('puts today in Today and yesterday in This week, by calendar day', () => {
    const groups = groupNotes([note(1, { updated_at: daysAgo(0) }), note(2, { updated_at: daysAgo(1) })], undefined, NOW);
    expect(groups.map((g) => [g.key, g.notes.map((n) => n.id)])).toEqual([['today', [1]], ['week', [2]]]);
  });
  it('groups by the stamp it is given, not the live updated_at', () => {
    const n = note(7, { updated_at: daysAgo(0) });
    const groups = groupNotes([n], () => daysAgo(20), NOW);
    expect(groups[0].key).toBe('earlier');
  });
});

describe('noteDateLabel', () => {
  it('counts calendar days in local time, not 24-hour blocks', () => {
    const late = new Date(NOW); late.setHours(23, 30, 0, 0);
    const nextMorning = new Date(late); nextMorning.setDate(late.getDate() + 1); nextMorning.setHours(8, 0, 0, 0);
    expect(daysAgoLocal(late.toISOString(), nextMorning.getTime())).toBe(1);
    expect(daysAgoLocal(nextMorning.toISOString(), nextMorning.getTime())).toBe(0);
  });
  it('shows the time today, the weekday this week, and the year only when it is not this year', () => {
    expect(noteDateLabel(daysAgo(0), NOW, 'en-GB')).toMatch(/^\d{2}:\d{2}$/);
    expect(noteDateLabel(daysAgo(3), NOW, 'en-GB')).toMatch(/^[A-Z][a-z]{2}$/);
    expect(noteDateLabel(daysAgo(30), NOW, 'en-GB')).not.toMatch(/20\d\d/);
    expect(noteDateLabel(daysAgo(400), NOW, 'en-GB')).toMatch(/2025/);
  });
});

describe('rowText', () => {
  it('splits the body into lines at block ends and <br>', () => {
    expect(bodyLines('<p>one</p><p></p><ul><li>two</li></ul>three<br>four')).toEqual(['one', 'two', 'three', 'four']);
  });
  it('treats an empty title or "New Note" as a placeholder', () => {
    expect(isPlaceholderTitle('')).toBe(true);
    expect(isPlaceholderTitle('  new note ')).toBe(true);
    expect(isPlaceholderTitle('New Notebook')).toBe(false);
  });
  it('keeps a real title and previews the whole body', () => {
    expect(rowText({ title: 'Plan', content: '<p>a</p><p>b</p>' })).toEqual({ title: 'Plan', derived: false, preview: 'a b' });
  });
  it('uses the first body line for a placeholder title, and nothing for an empty note', () => {
    expect(rowText({ title: 'New Note', content: '<p>Groceries</p><p>milk</p>' })).toEqual({ title: 'Groceries', derived: true, preview: 'milk' });
    expect(rowText({ title: '', content: '<p></p>' })).toEqual({ title: null, derived: true, preview: '' });
  });
});

describe('orderNotes', () => {
  it('puts Inbox first, then pinned, then newest, whatever order the server sent', () => {
    const rows = [
      note(1, { is_pinned: true, updated_at: daysAgo(5) }),
      note(2, { updated_at: daysAgo(0) }),
      note(3, { title: 'Inbox', updated_at: daysAgo(9) }),
      note(4, { is_pinned: true, updated_at: daysAgo(1) }),
      note(5, { updated_at: daysAgo(3) }),
    ];
    expect(orderNotes(rows).map((n) => n.id)).toEqual([3, 4, 1, 2, 5]);
  });
  it('uses the Inbox it is given and leaves the input alone', () => {
    const rows = [note(1, { updated_at: daysAgo(2) }), note(2, { updated_at: daysAgo(1) })];
    expect(orderNotes(rows, rows[0]).map((n) => n.id)).toEqual([1, 2]);
    expect(rows.map((n) => n.id)).toEqual([1, 2]);
  });
  it('with no Inbox is just pinned then newest', () => {
    expect(orderNotes([note(1, { updated_at: daysAgo(2) }), note(2, { updated_at: daysAgo(1) })]).map((n) => n.id)).toEqual([2, 1]);
  });
});
