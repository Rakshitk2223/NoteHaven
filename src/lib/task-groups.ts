// Pure: groups open tasks by when they're due. No Supabase import (tested with Vitest).

export interface GroupableTask {
  id: number;
  is_pinned?: boolean | null;
  due_date?: string | null;
  created_at?: string | null;
}

export type TaskGroupKey = 'pinned' | 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'none';

export const TASK_GROUP_LABEL: Record<TaskGroupKey, string> = {
  pinned: 'Pinned',
  overdue: 'Overdue',
  today: 'Today',
  tomorrow: 'Tomorrow',
  week: 'Next 7 days',
  later: 'Later',
  none: 'No due date',
};

const ORDER: TaskGroupKey[] = ['pinned', 'overdue', 'today', 'tomorrow', 'week', 'later', 'none'];

/** Whole days from `todayYMD` to `due` (both `YYYY-MM-DD`); negative = overdue. */
export function daysBetween(todayYMD: string, due: string): number {
  const [y1, m1, d1] = todayYMD.split('-').map(Number);
  const [y2, m2, d2] = due.slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export function taskGroupOf(task: GroupableTask, todayYMD: string): TaskGroupKey {
  if (task.is_pinned) return 'pinned';
  if (!task.due_date) return 'none';
  const d = daysBetween(todayYMD, task.due_date);
  if (d < 0) return 'overdue';
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d <= 7) return 'week';
  return 'later';
}

/**
 * Non-empty groups in reading order. Dated tasks sort by due date, then newest
 * first; undated ones newest first. Pinned tasks keep their own group at the top.
 */
export function groupOpenTasks<T extends GroupableTask>(tasks: T[], todayYMD: string): { key: TaskGroupKey; label: string; tasks: T[] }[] {
  const buckets = new Map<TaskGroupKey, T[]>();
  for (const t of tasks) {
    const k = taskGroupOf(t, todayYMD);
    const list = buckets.get(k);
    if (list) list.push(t); else buckets.set(k, [t]);
  }
  const newest = (a: T, b: T) => (b.created_at ?? '').localeCompare(a.created_at ?? '');
  const byDue = (a: T, b: T) => {
    const ad = a.due_date?.slice(0, 10) ?? '';
    const bd = b.due_date?.slice(0, 10) ?? '';
    if (ad && bd && ad !== bd) return ad.localeCompare(bd);
    if (ad && !bd) return -1;
    if (!ad && bd) return 1;
    return newest(a, b);
  };
  return ORDER.filter((k) => buckets.has(k)).map((k) => ({
    key: k,
    label: TASK_GROUP_LABEL[k],
    tasks: [...buckets.get(k)!].sort(byDue),
  }));
}

/** The caption under a task: "Due today", "Overdue by 3 days", "Due Fri 26 Dec". */
export function dueCaption(due: string, todayYMD: string, formatDay: (ymd: string) => string): string {
  const d = daysBetween(todayYMD, due);
  if (d === 0) return 'Due today';
  if (d === 1) return 'Due tomorrow';
  if (d === -1) return 'Overdue by 1 day';
  if (d < 0) return `Overdue by ${-d} days`;
  return `Due ${formatDay(due.slice(0, 10))}`;
}
