import { describe, expect, it } from 'vitest';
import { daysBetween, dueCaption, groupOpenTasks, taskGroupOf } from '../task-groups';

const TODAY = '2026-12-19';

describe('daysBetween', () => {
  it('counts calendar days across a month and year end', () => {
    expect(daysBetween(TODAY, '2026-12-19')).toBe(0);
    expect(daysBetween(TODAY, '2027-01-02')).toBe(14);
    expect(daysBetween(TODAY, '2026-11-30')).toBe(-19);
  });
  it('ignores a time part on the due date', () => {
    expect(daysBetween(TODAY, '2026-12-20T00:00:00')).toBe(1);
  });
});

describe('taskGroupOf', () => {
  it('puts pinned first whatever the date', () => {
    expect(taskGroupOf({ id: 1, is_pinned: true, due_date: '2026-12-01' }, TODAY)).toBe('pinned');
  });
  it('buckets by due date', () => {
    const g = (due: string | null) => taskGroupOf({ id: 1, due_date: due }, TODAY);
    expect(g(null)).toBe('none');
    expect(g('2026-12-18')).toBe('overdue');
    expect(g('2026-12-19')).toBe('today');
    expect(g('2026-12-20')).toBe('tomorrow');
    expect(g('2026-12-26')).toBe('week');
    expect(g('2026-12-27')).toBe('later');
  });
});

describe('groupOpenTasks', () => {
  it('returns non-empty groups in reading order, dated tasks soonest first', () => {
    const groups = groupOpenTasks([
      { id: 1, due_date: null, created_at: '2026-12-01' },
      { id: 2, due_date: '2026-12-25', created_at: '2026-12-01' },
      { id: 3, due_date: '2026-12-21', created_at: '2026-12-01' },
      { id: 4, due_date: '2026-12-10', created_at: '2026-12-01' },
      { id: 5, due_date: null, created_at: '2026-12-05' },
      { id: 6, is_pinned: true, due_date: null, created_at: '2026-12-01' },
    ], TODAY);
    expect(groups.map((g) => g.key)).toEqual(['pinned', 'overdue', 'week', 'none']);
    expect(groups[2].tasks.map((t) => t.id)).toEqual([3, 2]);
    expect(groups[3].tasks.map((t) => t.id)).toEqual([5, 1]);
  });
});

describe('dueCaption', () => {
  const fmt = (ymd: string) => `<${ymd}>`;
  it('reads in words near today and as a date further out', () => {
    expect(dueCaption('2026-12-19', TODAY, fmt)).toBe('Due today');
    expect(dueCaption('2026-12-20', TODAY, fmt)).toBe('Due tomorrow');
    expect(dueCaption('2026-12-18', TODAY, fmt)).toBe('Overdue by 1 day');
    expect(dueCaption('2026-12-16', TODAY, fmt)).toBe('Overdue by 3 days');
    expect(dueCaption('2026-12-30', TODAY, fmt)).toBe('Due <2026-12-30>');
  });
});
