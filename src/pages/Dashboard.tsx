import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Settings2, LayoutDashboard, Lock, ListChecks, CalendarDays, Wallet, ChevronDown, CheckCircle2 } from 'lucide-react';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { PageShell } from '@/components/PageShell';
import { Stagger } from '@/components/ui/motion';
import { supabase } from '@/integrations/supabase/client';
import { liveTitles } from '@/lib/media-live';
import { useToast } from '@/components/ui/use-toast';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ToastAction } from '@/components/ui/toast';
import { fetchUserTags, type Tag } from '@/lib/tags';
import { getUpcomingRenewals, calculateNextRenewalDate, type UpcomingRenewal } from '@/lib/subscriptions';
import { getLedgerSummary, getMonthName, formatCurrency } from '@/lib/ledger';
import { parseYMD, dateToYMD } from '@/lib/date-utils';
import {
  loadWidgets,
  saveWidgets,
  resetWidgets,
  DEFAULT_WIDGETS,
  type DashboardWidget
} from '@/lib/dashboard';
import {
  WidgetManager,
  StatsWidget,
  TasksWidget,
  NotesWidget,
  MediaWidget,
  PromptsWidget,
  PinnedWidget,
  TagsWidget,
  CountdownsWidget,
  BirthdaysWidget,
  SubscriptionsWidget,
  CalendarMiniWidget,
  TodayWidget,
  LedgerWidget
} from '@/components/dashboard';
import { MediaDoor } from '@/components/dashboard/launcher/MediaDoor';
import { JumpBar, NotesDoor, PinnedCommands, QuietLinks, type QuietLink } from '@/components/dashboard/launcher/LauncherPanels';
import { useVaultCount } from '@/components/dashboard/launcher/useLauncherData';
import { MasonryItem } from '@/components/dashboard/MasonryItem';
import { packTwoColumns } from '@/lib/dashboard-pack';
// The same "untitled" rule as the Notes list.
import { isPlaceholderTitle } from '@/lib/notes-view';
import { cn } from '@/lib/utils';
import { LoadError } from '@/components/ListPage';

interface Task {
  id: number;
  task_text: string;
  is_completed: boolean;
  due_date?: string | null;
}

interface Note {
  id: number;
  title: string | null;
  updated_at: string;
}

interface MediaItem {
  id: number;
  title: string;
  type: string;
}

interface Prompt {
  id: number;
  title: string;
}

interface PinnedItem {
  id: number;
  type: 'note' | 'task' | 'prompt';
  title: string;
  updated_at?: string;
}

interface Countdown {
  id: number;
  event_name: string;
  event_date: string;
}

interface Birthday {
  id: number;
  name: string;
  date_of_birth: string;
}

interface CalendarEvent {
  date: string;
  type: 'task' | 'birthday' | 'subscription' | 'countdown';
  label: string;
  /** Tasks only: lets a tick take the task's dot off the calendar. */
  taskId?: number;
}

interface LedgerSummaryData {
  income: number;
  expenses: number;
  net: number;
  month: string;
  year: number;
}

/**
 * next_renewal_date is only written when a subscription is saved, so after one cycle
 * the RPC hands back past dates and the widget read "In -34 days" (audit F-L03).
 * Roll each one forward to its next real renewal ON READ (never persisted), keep
 * the ones inside the window, soonest first.
 */
const rollRenewalsForward = (
  rows: UpcomingRenewal[],
  windowDays: number,
  endDates: Map<number, string>,
): UpcomingRenewal[] => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayYMD = dateToYMD(today);
  return rows
    // An ENDED subscription (end_date before today) has no next renewal (UX-33).
    .filter((r) => { const end = endDates.get(r.id); return !end || end >= todayYMD; })
    .map((r) => {
      if (!r.next_renewal_date || r.next_renewal_date.slice(0, 10) >= todayYMD) return r;
      if (r.billing_cycle !== 'monthly' && r.billing_cycle !== 'yearly') return r;
      const next = calculateNextRenewalDate(r.next_renewal_date.slice(0, 10), r.billing_cycle);
      const days = Math.round((parseYMD(next).getTime() - today.getTime()) / 86_400_000);
      return { ...r, next_renewal_date: next, days_until: days };
    })
    // …nor one whose rolled-forward date falls after its end date.
    .filter((r) => { const end = endDates.get(r.id); return !end || r.next_renewal_date.slice(0, 10) <= end; })
    .filter((r) => r.days_until >= 0 && r.days_until <= windowDays)
    .sort((a, b) => a.days_until - b.days_until);
};

/** A note still called "New Note" (or untitled) is usually an empty one: don't feature it. */
/** What each widget says in the "All clear" line when it has nothing to show. */
const ALL_CLEAR: Record<string, { text: string; to: string }> = {
  today: { text: 'Nothing due today', to: '/calendar' },
  tasks: { text: 'No open tasks', to: '/tasks' },
  subscriptions: { text: 'No renewals in 30 days', to: '/subscriptions' },
  birthdays: { text: 'No birthdays saved', to: '/birthdays' },
  notes: { text: 'No notes yet', to: '/notes' },
  media: { text: 'Nothing in progress', to: '/media' },
  prompts: { text: 'No favourite prompts', to: '/library' },
  pinned: { text: 'Nothing pinned', to: '/notes' },
  tags: { text: 'No tags yet', to: '/tags' },
  ledger: { text: 'No money in or out this month', to: '/ledger' },
};

/** Pages the Launcher's quiet links already open (Vault, Tasks, Calendar, Money). */
const QUIET_LINK_ROUTES = new Set(['/vault', '/tasks', '/calendar', '/ledger']);


/** Union of two task lists by id, first list wins (keeps due-date order first). */
const mergeTasks = (first: Task[], second: Task[]): Task[] => {
  const seen = new Set(first.map((t) => t.id));
  return [...first, ...second.filter((t) => !seen.has(t.id))];
};

/** The folded widgets whose data loads only when "More" opens (fetchWidgetExtras). */
const EXTRA_WIDGETS = new Set<DashboardWidget['type']>(['stats', 'media', 'prompts', 'pinned', 'tags']);

const Dashboard = () => {
  const [loading, setLoading] = useState(true);
  const [widgets, setWidgets] = useState<DashboardWidget[]>(DEFAULT_WIDGETS);
  const [widgetsLoaded, setWidgetsLoaded] = useState(false);
  const [isManagerOpen, setIsManagerOpen] = useState(false);
  const [fillSpace, setFillSpace] = useState<boolean>(() => {
    try {
      return localStorage.getItem('dashboard_fill_space') === '1';
    } catch {
      return false;
    }
  });
  // The old widget grid lives under the Launcher, folded away by default
  // (Countdowns have no other home, so it stays reachable).
  const [moreOpen, setMoreOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('dashboard_more_open') === '1';
    } catch {
      return false;
    }
  });
  // Every Launcher read failed: an inline panel with Retry, not a toast over a blank page.
  const [loadFailed, setLoadFailed] = useState(false);

  const [tasks, setTasks] = useState<Task[]>([]);
  // Incomplete tasks with a due date (overdue → +60 days), ordered by due date. The
  // Today widget and mini-calendar used to read only the 10 newest-CREATED pending
  // tasks, so an older overdue task never showed (audit F-D03).
  const [dueTasks, setDueTasks] = useState<Task[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [pinnedItems, setPinnedItems] = useState<PinnedItem[]>([]);
  const [countdowns, setCountdowns] = useState<Countdown[]>([]);
  const [birthdays, setBirthdays] = useState<Birthday[]>([]);
  const [renewals, setRenewals] = useState<UpcomingRenewal[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [stats, setStats] = useState({
    prompts: 0,
    media: 0,
    tasks: 0,
    completedTasks: 0,
    notes: 0
  });
  const [ledgerData, setLedgerData] = useState<LedgerSummaryData | null>(null);
  // Both task reads failed: say so instead of "Nothing due today".
  const [tasksFailed, setTasksFailed] = useState(false);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);

  const { toast } = useToast();
  const navigate = useNavigate();
  const completingTasksRef = useRef<Set<number>>(new Set());

  const fetchDashboardData = useCallback(async () => {
    try {
      setLoading(true);

      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) throw new Error('User not authenticated');

      // allSettled, not all: a single failing table used to reject the whole
      // batch and leave every widget blank. Each widget now degrades alone.
      // Everything runs in one wave — stats/tags/renewals/ledger used to be
      // awaited one after another, adding four sequential round trips.
      // Only what the Launcher shows. The folded widgets' own data (media list,
      // prompts, pinned, stats, tags) loads when "More" opens: fetchWidgetExtras.
      const [
        tasksResult,
        notesResult,
        countdownResult,
        birthdaysResult,
        renewalsResult,
        ledgerResult,
        dueTasksResult,
        endDatesResult
      ] = await Promise.allSettled([
        fetchPendingTasks(userId),
        fetchRecentNotes(userId),
        fetchCountdowns(userId),
        fetchBirthdays(userId),
        getUpcomingRenewals(30),
        fetchLedgerSummary(),
        fetchDueTasks(userId),
        fetchSubscriptionEndDates(userId)
      ]);

      const value = <T,>(r: PromiseSettledResult<T>, label: string, fallback: T): T => {
        if (r.status === 'fulfilled') return r.value;
        console.error(`Dashboard: failed to load ${label}`, r.reason);
        return fallback;
      };

      const tasksData = value(tasksResult, 'tasks', [] as Task[]);
      const dueTasksData = value(dueTasksResult, 'due tasks', [] as Task[]);
      const birthdaysData = value(birthdaysResult, 'birthdays', [] as Birthday[]);
      const renewalsData = rollRenewalsForward(
        value(renewalsResult, 'renewals', [] as UpcomingRenewal[]),
        30,
        value(endDatesResult, 'subscription end dates', new Map<number, string>()),
      );
      const countdownsData = value(countdownResult, 'countdowns', [] as Countdown[]);

      setTasks(tasksData);
      setDueTasks(dueTasksData);
      setTasksFailed(tasksResult.status === 'rejected' && dueTasksResult.status === 'rejected');
      setNotes(value(notesResult, 'notes', [] as Note[]));
      setCountdowns(countdownsData);
      setBirthdays(birthdaysData);
      setRenewals(renewalsData);
      setLedgerData(ledgerResult.status === 'fulfilled' ? ledgerResult.value : null);

      setCalendarEvents(
        generateCalendarEvents(mergeTasks(dueTasksData, tasksData), birthdaysData, renewalsData, countdownsData)
      );

      // Only shout if the whole page is useless; individual gaps are logged above.
      const failures = [
        tasksResult, notesResult, countdownResult, birthdaysResult, dueTasksResult
      ].filter((r) => r.status === 'rejected');
      setLoadFailed(failures.length === 5);
    } catch (error) {
      console.error('Error fetching dashboard data:', error);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  // The folded widgets' data: fetched once, the first time "More" opens.
  const [extrasLoading, setExtrasLoading] = useState(false);
  // Until the first extras read settles, the folded widgets that need it show
  // skeletons; the Launcher's own widgets keep showing their data meanwhile.
  const [extrasReady, setExtrasReady] = useState(false);
  const extrasLoadedRef = useRef(false);
  const fetchWidgetExtras = useCallback(async () => {
    if (extrasLoadedRef.current) return;
    extrasLoadedRef.current = true;
    setExtrasLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) throw new Error('User not authenticated');
      const [mediaResult, promptsResult, pinnedResult, statsResult, tagsResult] = await Promise.allSettled([
        fetchWatchingMedia(userId),
        fetchFavoritePrompts(userId),
        fetchPinnedItems(userId),
        fetchStats(userId),
        fetchUserTags()
      ]);
      const value = <T,>(r: PromiseSettledResult<T>, label: string, fallback: T): T => {
        if (r.status === 'fulfilled') return r.value;
        console.error(`Dashboard: failed to load ${label}`, r.reason);
        return fallback;
      };
      setMedia(value(mediaResult, 'media', [] as MediaItem[]));
      setPrompts(value(promptsResult, 'prompts', [] as Prompt[]));
      setPinnedItems(value(pinnedResult, 'pinned items', [] as PinnedItem[]));
      setStats(value(statsResult, 'stats', { prompts: 0, media: 0, tasks: 0, completedTasks: 0, notes: 0 }));
      setTags(value(tagsResult, 'tags', [] as Tag[]));
    } catch (error) {
      extrasLoadedRef.current = false; // let the next open try again
      console.error('Dashboard: failed to load widget extras', error);
    } finally {
      setExtrasLoading(false);
      setExtrasReady(true);
    }
  }, []);

  useEffect(() => {
    if (moreOpen) void fetchWidgetExtras();
  }, [moreOpen, fetchWidgetExtras]);

  useEffect(() => {
    const initWidgets = async () => {
      const loaded = await loadWidgets();
      setWidgets(loaded);
      setWidgetsLoaded(true);
    };
    initWidgets();
  }, []);

  const fetchPendingTasks = async (userId: string): Promise<Task[]> => {
    const { data, error } = await supabase
      .from('tasks')
      .select('id, task_text, is_completed, due_date')
      .eq('user_id', userId)
      .eq('is_completed', false)
      .order('created_at', { ascending: false })
      .limit(10);

    if (error) throw error;
    return data || [];
  };

  const fetchDueTasks = async (userId: string): Promise<Task[]> => {
    const horizon = new Date();
    horizon.setDate(horizon.getDate() + 60);
    const { data, error } = await supabase
      .from('tasks')
      .select('id, task_text, is_completed, due_date')
      .eq('user_id', userId)
      .eq('is_completed', false)
      .not('due_date', 'is', null)
      .lte('due_date', dateToYMD(horizon))
      .order('due_date', { ascending: true })
      .limit(100);

    if (error) throw error;
    return data || [];
  };

  // The renewals RPC doesn't return end_date; this light read lets the widget drop
  // ended subscriptions instead of rolling them forward.
  const fetchSubscriptionEndDates = async (userId: string): Promise<Map<number, string>> => {
    const { data, error } = await supabase
      .from('subscriptions')
      .select('id, end_date')
      .eq('user_id', userId)
      .not('end_date', 'is', null);
    if (error) throw error;
    return new Map((data || []).map((s) => [s.id, String(s.end_date).slice(0, 10)]));
  };

  const fetchRecentNotes = async (userId: string): Promise<Note[]> => {
    const { data, error } = await supabase
      .from('notes')
      .select('id, title, updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(10);

    if (error) throw error;
    return data || [];
  };

  const fetchWatchingMedia = async (userId: string): Promise<MediaItem[]> => {
    // 'Reading' is the status every manga/manhwa/manhua row uses, so filtering
    // on 'Watching' alone hid half the library from its own widget (audit BUG-10).
    const base = () =>
      liveTitles(supabase
        .from('media_tracker')
        .select('id, title, type')
        .eq('user_id', userId))
        .in('status', ['Watching', 'Reading'])
        .limit(10);

    // Order by genuine last activity; gracefully fall back if migration 11
    // (the last_activity_at column) hasn't been run yet.
    let { data, error } = await base().order('last_activity_at', {
      ascending: false,
      nullsFirst: false
    });
    if (error) {
      ({ data, error } = await base().order('updated_at', { ascending: false }));
    }

    if (error) throw error;
    return data || [];
  };

  const fetchFavoritePrompts = async (userId: string): Promise<Prompt[]> => {
    const { data, error } = await supabase
      .from('prompts')
      .select('id, title')
      .eq('user_id', userId)
      .eq('is_favorited', true)
      .order('created_at', { ascending: false })
      .limit(10);

    if (error) throw error;
    return data || [];
  };

  const fetchPinnedItems = async (userId: string): Promise<PinnedItem[]> => {
    const [notesPinned, tasksPinned, promptsPinned] = await Promise.all([
      supabase
        .from('notes')
        .select('id, title, updated_at')
        .eq('user_id', userId)
        .eq('is_pinned', true)
        .order('updated_at', { ascending: false })
        .limit(5),
      supabase
        .from('tasks')
        .select('id, task_text, updated_at')
        .eq('user_id', userId)
        .eq('is_pinned', true)
        .order('updated_at', { ascending: false })
        .limit(5),
      supabase
        .from('prompts')
        .select('id, title, created_at')
        .eq('user_id', userId)
        .eq('is_pinned', true)
        .order('created_at', { ascending: false })
        .limit(5)
    ]);

    const items: PinnedItem[] = [];
    if (notesPinned.data)
      items.push(
        ...notesPinned.data.map((n) => ({
          id: n.id,
          type: 'note' as const,
          title: n.title || 'Untitled',
          updated_at: n.updated_at
        }))
      );
    if (tasksPinned.data)
      items.push(
        ...tasksPinned.data.map((t) => ({
          id: t.id,
          type: 'task' as const,
          title: t.task_text || 'Task',
          updated_at: t.updated_at
        }))
      );
    if (promptsPinned.data)
      items.push(
        ...promptsPinned.data.map((p) => ({
          id: p.id,
          type: 'prompt' as const,
          title: p.title || 'Prompt',
          // Prompts have no updated_at; without this the sort below compared
          // NaN and scattered pinned prompts to arbitrary positions.
          updated_at: p.created_at ?? undefined
        }))
      );

    return items
      .sort((a, b) => {
        const at = a.updated_at ? new Date(a.updated_at).getTime() : 0;
        const bt = b.updated_at ? new Date(b.updated_at).getTime() : 0;
        return bt - at;
      })
      .slice(0, 8);
  };

  // Counts come back in the Content-Range header with head:true — no row bodies
  // cross the wire. This used to download every task, note, media and prompt row
  // just to read .length, and re-ran on every task completion.
  const fetchStats = async (userId: string) => {
    const head = { count: 'exact' as const, head: true };

    const [tasksResult, completedResult, notesResult, mediaResult, promptsResult] =
      await Promise.all([
        supabase.from('tasks').select('*', head).eq('user_id', userId),
        supabase.from('tasks').select('*', head).eq('user_id', userId).eq('is_completed', true),
        supabase.from('notes').select('*', head).eq('user_id', userId),
        liveTitles(supabase.from('media_tracker').select('*', head).eq('user_id', userId)),
        supabase.from('prompts').select('*', head).eq('user_id', userId)
      ]);

    return {
      tasks: tasksResult.count ?? 0,
      completedTasks: completedResult.count ?? 0,
      notes: notesResult.count ?? 0,
      media: mediaResult.count ?? 0,
      prompts: promptsResult.count ?? 0
    };
  };

  const fetchCountdowns = async (userId: string): Promise<Countdown[]> => {
    const { data, error } = await supabase
      .from('countdowns')
      .select('id, event_name, event_date')
      .eq('user_id', userId)
      .order('event_date', { ascending: true });

    if (error) throw error;
    return data || [];
  };

  const fetchBirthdays = async (userId: string): Promise<Birthday[]> => {
    const { data, error } = await supabase
      .from('birthdays')
      .select('id, name, date_of_birth')
      .eq('user_id', userId);

    if (error) throw error;
    return data || [];
  };

  const fetchLedgerSummary = async (): Promise<LedgerSummaryData> => {
    // Use the shared RPC-backed helper so month boundaries are computed server-side
    // (avoids the UTC-drift bug from toISOString() on local Date objects in IST).
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1; // getLedgerSummary expects a 1-based month

    const summary = await getLedgerSummary(year, month);

    return {
      income: summary.totalIncome,
      expenses: summary.totalExpense,
      net: summary.netBalance,
      month: getMonthName(month),
      year,
    };
  };

  const generateCalendarEvents = (
    tasks: Task[],
    birthdays: Birthday[],
    renewals: UpcomingRenewal[],
    countdowns: Countdown[]
  ): CalendarEvent[] => {
    const events: CalendarEvent[] = [];
    const now = new Date();

    // Tasks only mark the calendar when they actually have a due date.
    tasks.forEach((task) => {
      if (!task.due_date) return;
      events.push({
        date: task.due_date.slice(0, 10),
        type: 'task',
        label: task.task_text || 'Task',
        taskId: task.id
      });
    });

    // Birthdays: place on the actual day for BOTH this year and next, so the
    // dot shows whether the birthday is earlier or later in the viewed month
    // (and still appears when paging into next year, e.g. January birthdays).
    birthdays.forEach((birthday) => {
      const base = parseYMD(birthday.date_of_birth);
      [now.getFullYear(), now.getFullYear() + 1].forEach((yr) => {
        events.push({
          date: dateToYMD(new Date(yr, base.getMonth(), base.getDate())),
          type: 'birthday',
          label: `${birthday.name}'s birthday`,
        });
      });
    });

    // Renewals: use the real next renewal date from the RPC.
    renewals.forEach((renewal) => {
      if (!renewal.next_renewal_date) return;
      events.push({
        date: renewal.next_renewal_date.slice(0, 10),
        type: 'subscription',
        label: `${renewal.name} renews`
      });
    });

    countdowns.forEach((countdown) => {
      events.push({
        date: countdown.event_date.slice(0, 10),
        type: 'countdown',
        label: countdown.event_name
      });
    });

    return events;
  };

  const setTaskDone = async (taskId: number, done: boolean) => {
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) throw new Error('User not authenticated');
    const { error } = await supabase
      .from('tasks')
      .update({ is_completed: done })
      .eq('id', taskId)
      .eq('user_id', userId);
    if (error) throw error;
  };

  // Put a ticked task back in the lists (and its calendar dot), in their orders.
  const restoreTask = (taskToComplete?: Task, dueToComplete?: Task) => {
    if (taskToComplete) setTasks((prev) => (prev.some((t) => t.id === taskToComplete.id) ? prev : [taskToComplete, ...prev]));
    if (dueToComplete) {
      setDueTasks((prev) => (prev.some((t) => t.id === dueToComplete.id)
        ? prev
        : [...prev, dueToComplete].sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''))));
    }
    const withDate = dueToComplete ?? taskToComplete;
    if (withDate?.due_date) {
      setCalendarEvents((prev) => [
        ...prev,
        { date: withDate.due_date!.slice(0, 10), type: 'task', label: withDate.task_text || 'Task', taskId: withDate.id }
      ]);
    }
  };

  const handleTaskComplete = async (taskId: number) => {
    if (completingTasksRef.current.has(taskId)) return;
    completingTasksRef.current.add(taskId);

    const taskToComplete = tasks.find((t) => t.id === taskId);
    const dueToComplete = dueTasks.find((t) => t.id === taskId);

    // Off the lists and the calendar at once; the write follows.
    setTasks((prev) => prev.filter((task) => task.id !== taskId));
    setDueTasks((prev) => prev.filter((task) => task.id !== taskId));
    setCalendarEvents((prev) => prev.filter((e) => !(e.type === 'task' && e.taskId === taskId)));

    try {
      await setTaskDone(taskId, true);

      // A mis-tap on the phone costs one more tap, not a trip to /tasks.
      const undo = async () => {
        try {
          await setTaskDone(taskId, false);
          restoreTask(taskToComplete, dueToComplete);
          setStats((prev) => ({ ...prev, completedTasks: Math.max(0, prev.completedTasks - 1) }));
        } catch {
          toast({ title: 'Couldn’t undo', description: 'The task is still marked done.', variant: 'destructive' });
        }
      };
      toast({
        title: 'Task done',
        description: taskToComplete?.task_text ?? dueToComplete?.task_text,
        action: <ToastAction altText="Undo" onClick={() => void undo()}>Undo</ToastAction>
      });

      // The counts are derivable — no need to re-query for one checkbox.
      setStats((prev) => ({ ...prev, completedTasks: prev.completedTasks + 1 }));
    } catch (error) {
      restoreTask(taskToComplete, dueToComplete);
      toast({ title: 'Couldn’t complete the task', description: 'It’s back in the list. Try again.', variant: 'destructive' });
    } finally {
      completingTasksRef.current.delete(taskId);
    }
  };

  const handleAddCountdown = async (name: string, date: string) => {
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) return;

    const { data, error } = await supabase
      .from('countdowns')
      .insert([
        { user_id: userId, event_name: name, event_date: date }
      ])
      .select()
      .single();

    if (error || !data) {
      toast({ title: 'Couldn’t add the countdown', description: 'Check your connection and try again.', variant: 'destructive' });
      return;
    }

    setCountdowns((prev) =>
      [...prev, data].sort((a, b) => a.event_date.localeCompare(b.event_date))
    );
    // Keep the mini-calendar in step with the new event.
    setCalendarEvents((prev) => [
      ...prev,
      { date: data.event_date.slice(0, 10), type: 'countdown', label: data.event_name }
    ]);
  };

  // Delete at once with Undo (UI-RULES §6): Undo writes the same countdown back.
  const handleDeleteCountdown = async (id: number) => {
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    const removed = countdowns.find((c) => c.id === id);
    if (!userId || !removed) return;

    const dropEvent = (name: string) => setCalendarEvents((prev) =>
      prev.filter((e) => !(e.type === 'countdown' && e.label === name)));
    const putBack = (c: Countdown) => {
      setCountdowns((prev) => [...prev.filter((x) => x.id !== c.id), c].sort((a, b) => a.event_date.localeCompare(b.event_date)));
      setCalendarEvents((prev) => [...prev, { date: c.event_date.slice(0, 10), type: 'countdown', label: c.event_name }]);
    };

    setCountdowns((prev) => prev.filter((c) => c.id !== id));
    dropEvent(removed.event_name);
    const { error } = await supabase.from('countdowns').delete().eq('id', id).eq('user_id', userId);
    if (error) {
      putBack(removed);
      toast({ title: 'Couldn’t delete the countdown', description: 'It’s back. Try again.', variant: 'destructive' });
      return;
    }
    const undo = async () => {
      const { data, error: insertError } = await supabase
        .from('countdowns')
        .insert([{ user_id: userId, event_name: removed.event_name, event_date: removed.event_date }])
        .select()
        .single();
      if (insertError || !data) {
        toast({ title: 'Couldn’t restore it', description: 'Add the countdown again from More.', variant: 'destructive' });
        return;
      }
      putBack(data as Countdown);
    };
    toast({
      title: 'Countdown deleted',
      description: removed.event_name,
      action: <ToastAction altText="Undo delete" onClick={() => void undo()}>Undo</ToastAction>,
    });
  };

  const handleWidgetsChange = async (newWidgets: DashboardWidget[]) => {
    setWidgets(newWidgets);
    await saveWidgets(newWidgets);
  };

  const toggleFillSpace = () =>
    setFillSpace((v) => {
      const next = !v;
      try {
        localStorage.setItem('dashboard_fill_space', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });

  const handleResetLayout = async () => {
    const defaultWidgets = await resetWidgets();
    setWidgets(defaultWidgets);
  };

  const renderWidget = (widget: DashboardWidget) => {
    const needsExtras = EXTRA_WIDGETS.has(widget.type);
    const commonProps = {
      widget,
      // Opening "More" used to flip the already-loaded Today/Calendar widgets
      // back to skeletons while the extras loaded.
      isLoading: loading || (needsExtras && (extrasLoading || !extrasReady))
    };

    switch (widget.type) {
      case 'today':
        return (
          <TodayWidget
            {...commonProps}
            events={calendarEvents}
            tasks={mergeTasks(dueTasks, tasks)}
            loadError={tasksFailed}
            onRetry={() => void fetchDashboardData()}
            onTaskComplete={handleTaskComplete}
            onNavigate={(path) => navigate(path)}
          />
        );

      case 'stats':
        return (
          <StatsWidget
            {...commonProps}
            data={{
              prompts: stats.prompts,
              media: stats.media,
              tasks: stats.tasks,
              completedTasks: stats.completedTasks,
              notes: stats.notes
            }}
          />
        );

      case 'tasks':
        return (
          <TasksWidget
            {...commonProps}
            tasks={tasks}
            // Head-only counts from fetchStats, never below what's listed (count query failed → 0).
            pendingCount={Math.max(stats.tasks - stats.completedTasks, tasks.length)}
            loadError={tasksFailed}
            onRetry={() => void fetchDashboardData()}
            onTaskComplete={handleTaskComplete}
            onTaskClick={(id) => navigate(`/tasks?task=${id}`)}
          />
        );

      case 'notes':
        return (
          <NotesWidget
            {...commonProps}
            // "New Note" ×3 said nothing: untitled notes are left out unless they're all there is.
            notes={notes.some((n) => !isPlaceholderTitle(n.title)) ? notes.filter((n) => !isPlaceholderTitle(n.title)) : notes}
            onViewAll={() => navigate('/notes')}
            onNoteClick={(id) => navigate(`/notes?note=${id}`)}
          />
        );

      case 'media':
        return (
          <MediaWidget
            {...commonProps}
            media={media}
            onMediaClick={(id) => navigate(`/media${id ? `?media=${id}` : ''}`)}
          />
        );

      case 'prompts':
        return (
          <PromptsWidget
            {...commonProps}
            prompts={prompts}
            onViewAll={() => navigate('/library')}
            onPromptClick={(id) => navigate(`/library?prompt=${id}`)}
          />
        );

      case 'pinned':
        return (
          <PinnedWidget
            {...commonProps}
            items={pinnedItems}
            onItemClick={(item) => {
              switch (item.type) {
                case 'task':
                  navigate(`/tasks?task=${item.id}`);
                  break;
                case 'prompt':
                  navigate(`/library?prompt=${item.id}`);
                  break;
                case 'note':
                  navigate(`/notes?note=${item.id}`);
                  break;
              }
            }}
          />
        );

      case 'tags':
        return (
          <TagsWidget
            {...commonProps}
            tags={tags}
            // /notes never read a ?tag= param — the tag landing page is /tags/:name.
            onTagClick={(tag) => navigate(`/tags/${encodeURIComponent(tag.name)}`)}
          />
        );

      case 'countdowns':
        return (
          <CountdownsWidget
            {...commonProps}
            countdowns={countdowns}
            onAdd={handleAddCountdown}
            // Route through the confirm dialog below — the trash icon used to
            // delete on a single click while this dialog sat unreachable.
            onDelete={(id) => void handleDeleteCountdown(id)}
          />
        );

      case 'birthdays':
        return (
          <BirthdaysWidget
            {...commonProps}
            birthdays={birthdays}
            onViewAll={() => navigate('/birthdays')}
          />
        );

      case 'subscriptions':
        return (
          <SubscriptionsWidget
            {...commonProps}
            renewals={renewals}
            onViewAll={() => navigate('/subscriptions')}
          />
        );

      case 'calendar-mini':
        return (
          <CalendarMiniWidget
            {...commonProps}
            events={calendarEvents}
            // dateToYMD, not toISOString: local midnight in IST is the previous
            // day in UTC, so every date link used to land a day early.
            onDateClick={(date) => navigate(`/calendar?date=${dateToYMD(date)}`)}
          />
        );

      case 'ledger':
        return (
          <LedgerWidget
            {...commonProps}
            data={ledgerData || undefined}
          />
        );

      default:
        return null;
    }
  };

  const visibleWidgets = useMemo(() => {
    // Don't paint DEFAULT_WIDGETS while the saved layout is still in flight —
    // a customised dashboard used to render the stock layout then snap.
    if (!widgetsLoaded) return [];
    return widgets
      .filter((w) => w.visible)
      .slice()
      .sort((a, b) => a.position - b.position);
  }, [widgets, widgetsLoaded]);

  // Which widgets have nothing to show right now. Empty ones leave the grid and
  // become one quiet "All clear" line under it; a widget gets its card back the
  // moment it has content (butler, 2026-12-19). Countdowns keeps its card: its Add
  // button lives there.
  const isWidgetEmpty = (w: DashboardWidget): boolean => {
    if (loading) return false;
    const todayYMD = dateToYMD(new Date());
    switch (w.type) {
      case 'today':
        return !tasksFailed
          && !mergeTasks(dueTasks, tasks).some((t) => !t.is_completed && t.due_date && t.due_date.slice(0, 10) <= todayYMD)
          && !calendarEvents.some((e) => e.date === todayYMD && e.type !== 'task');
      case 'tasks': return !tasksFailed && tasks.length === 0;
      case 'notes': return notes.length === 0;
      case 'subscriptions': return renewals.length === 0;
      case 'birthdays': return birthdays.length === 0;
      case 'media': return !extrasLoading && extrasReady && media.length === 0;
      case 'prompts': return !extrasLoading && extrasReady && prompts.length === 0;
      case 'pinned': return !extrasLoading && extrasReady && pinnedItems.length === 0;
      case 'tags': return !extrasLoading && extrasReady && tags.length === 0;
      case 'countdowns': return !extrasLoading && extrasReady && countdowns.length === 0;
      case 'ledger': return !extrasLoading && extrasReady && (!ledgerData || (ledgerData.income === 0 && ledgerData.expenses === 0));
      default: return false;
    }
  };
  const emptyWidgets = visibleWidgets.filter((w) => w.type !== 'countdowns' && isWidgetEmpty(w));
  const gridWidgets = packTwoColumns(visibleWidgets.filter((w) => !emptyWidgets.includes(w)));

  const toggleMore = () =>
    setMoreOpen((v) => {
      const next = !v;
      try {
        localStorage.setItem('dashboard_more_open', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });

  // ?show=countdowns (from the Calendar and the Today widget): Countdowns have no
  // page, so open "More", show the widget if his layout hides it, and scroll to it.
  const [searchParams, setSearchParams] = useSearchParams();
  const showCountdowns = searchParams.get('show') === 'countdowns';
  useEffect(() => {
    if (!showCountdowns || !widgetsLoaded) return;
    setSearchParams((prev) => { const next = new URLSearchParams(prev); next.delete('show'); return next; }, { replace: true });
    setMoreOpen(true);
    try { localStorage.setItem('dashboard_more_open', '1'); } catch { /* ignore */ }
    const cd = widgets.find((w) => w.type === 'countdowns');
    if (cd && !cd.visible) {
      const nextPos = widgets.filter((w) => w.visible).length;
      void handleWidgetsChange(widgets.map((w) => (w.id === cd.id ? { ...w, visible: true, position: nextPos } : w)));
    }
    // After "More" and the widget have painted.
    window.setTimeout(() => {
      document.getElementById('widget-countdowns')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 350);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per deep link
  }, [showCountdowns, widgetsLoaded]);
  const countdownsShown = widgets.some((w) => w.type === 'countdowns' && w.visible);

  const vaultCount = useVaultCount();

  // The Launcher's quiet third tier: one line each, with the number that matters.
  const quietLinks = useMemo((): QuietLink[] => {
    // Never claim "nothing due" before the data is in.
    if (loading) {
      return [
        { icon: Lock, label: 'Vault', value: '', to: '/vault' },
        { icon: ListChecks, label: 'Tasks', value: '', to: '/tasks' },
        { icon: CalendarDays, label: 'Calendar', value: '', to: '/calendar' },
        { icon: Wallet, label: 'Money', value: '', to: '/ledger' }
      ];
    }
    const today = dateToYMD(new Date());
    const open = mergeTasks(dueTasks, tasks).filter((t) => t.due_date);
    const dueToday = open.filter((t) => t.due_date!.slice(0, 10) === today).length;
    const late = open.filter((t) => t.due_date!.slice(0, 10) < today).length;
    const taskText = tasksFailed
      ? 'Couldn’t load tasks'
      : dueToday || late
      ? [dueToday ? `${dueToday} due today` : '', late ? `${late} late` : ''].filter(Boolean).join(', ')
      : 'Nothing due today';

    const next = calendarEvents
      .filter((e) => e.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    const when = (ymd: string) => {
      const days = Math.round((parseYMD(ymd).getTime() - parseYMD(today).getTime()) / 86_400_000);
      if (days === 0) return 'today';
      if (days === 1) return 'tomorrow';
      return days < 7 ? format(parseYMD(ymd), 'EEE') : format(parseYMD(ymd), 'd MMM');
    };

    return [
      {
        icon: Lock,
        label: 'Vault',
        value: vaultCount.data != null ? `${vaultCount.data} ${vaultCount.data === 1 ? 'file' : 'files'}` : '',
        // No "Upload" label: Vault opens at its root and reads no upload param.
        to: '/vault'
      },
      { icon: ListChecks, label: 'Tasks', value: taskText, to: '/tasks' },
      { icon: CalendarDays, label: 'Calendar', value: next ? `${next.label} ${when(next.date)}` : 'Nothing coming up', to: '/calendar' },
      {
        icon: Wallet,
        label: 'Money',
        value: ledgerData ? `${formatCurrency(ledgerData.net)} net in ${ledgerData.month}` : 'Open the ledger',
        to: '/ledger'
      }
    ];
  }, [loading, tasksFailed, dueTasks, tasks, calendarEvents, ledgerData, vaultCount.data]);

  // The page's name as its title (UI-RULES §5), not a time-of-day greeting.
  const optionsMenu = (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Customize dashboard"
      title="Customize dashboard"
      onClick={() => setIsManagerOpen(true)}
    >
      <Settings2 />
    </Button>
  );

  return (
    <PageShell
      documentTitle="Dashboard" title="Dashboard" icon={LayoutDashboard} actions={optionsMenu} mobileActions={optionsMenu} hideSearch>
      <div className="space-y-4 lg:space-y-6">
        {loadFailed && <LoadError what="your dashboard" onRetry={() => void fetchDashboardData()} />}
        <JumpBar />
        <MediaDoor />
        {/* minmax(0,…) tracks: a long command must truncate, never widen the page. */}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] lg:gap-6">
          <PinnedCommands />
          <NotesDoor note={notes.find((n) => !isPlaceholderTitle(n.title)) ?? notes[0]} loading={loading} />
        </div>
        <QuietLinks links={quietLinks} />
      </div>

      <div className="mt-8 border-t border-border pt-4">
        <Button
          variant="ghost"
          onClick={toggleMore}
          aria-expanded={moreOpen}
          className="h-11 px-2"
        >
          <ChevronDown className={cn('h-4 w-4 transition-transform', moreOpen && 'rotate-180')} aria-hidden />
          {moreOpen ? 'Hide your widgets' : countdownsShown ? 'More: your widgets, countdowns and stats' : 'More: your widgets and stats'}
        </Button>
      </div>

      {!moreOpen ? null : !widgetsLoaded ? (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className={cn('zen-card loading-shimmer h-48', i === 0 && 'md:col-span-2')} />
          ))}
        </div>
      ) : (
        <>
        <Stagger
          className={cn(
            // Two columns from the iPad up, packed so no row has a hole (lib/dashboard-pack).
            'mt-4 grid grid-cols-1 md:grid-cols-2',
            fillSpace ? 'grid-flow-row-dense gap-6 [grid-auto-rows:4px]' : 'gap-4 sm:gap-6'
          )}
        >
          {gridWidgets.map(({ item: widget, wide }) => (
            <MasonryItem key={widget.id} id={`widget-${widget.type}`} fill={fillSpace} className={cn('min-w-0', wide && 'md:col-span-2')}>
              {renderWidget(widget)}
            </MasonryItem>
          ))}
        </Stagger>
        {emptyWidgets.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground" role="group" aria-label="All clear">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
            {emptyWidgets.map((w, i) => {
              const clear = ALL_CLEAR[w.type];
              if (!clear) return null;
              return (
                <span key={w.id} className="flex items-center gap-2">
                  {i > 0 && <span aria-hidden>·</span>}
                  {/* The quiet links above already go to these pages: plain text, no echo. */}
                  {QUIET_LINK_ROUTES.has(clear.to) ? (
                    <span className="inline-flex h-10 items-center md:h-8">{clear.text}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => navigate(clear.to)}
                      className="inline-flex h-10 items-center rounded-sm underline-offset-4 touch:min-h-[44px] hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-8"
                    >
                      {clear.text}
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}
        </>
      )}

      <WidgetManager
        isOpen={isManagerOpen}
        onClose={() => setIsManagerOpen(false)}
        widgets={widgets}
        onWidgetsChange={handleWidgetsChange}
        fillSpace={fillSpace}
        onToggleFillSpace={toggleFillSpace}
        onReset={handleResetLayout}
      />

    </PageShell>
  );
};

export default Dashboard;
