import { useState, useEffect, useRef, useId } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ChevronDown, ListTodo, MoreHorizontal, Pencil, Pin, PinOff, Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/DatePicker";
import { Skeleton } from "@/components/ui/skeleton";
import { PageShell } from "@/components/PageShell";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/components/ui/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { dateToYMD, parseYMD } from "@/lib/date-utils";
import { cn } from "@/lib/utils";
import { CompactTagSelector } from "@/components/CompactTagSelector";
import { TagBadge } from "@/components/TagBadge";
import { TagFilter } from "@/components/TagFilter";
import { fetchUserTags, setTaskTags, createTag, type Tag } from "@/lib/tags";
import { useListQuery, optimistic } from "@/hooks/use-list-query";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { dueCaption, daysBetween, groupOpenTasks, type TaskGroupKey } from "@/lib/task-groups";

interface Task {
  id: number;
  user_id: string;
  task_text: string;
  is_completed: boolean;
  created_at: string;
  is_pinned?: boolean;
  due_date?: string | null;
  tags?: Tag[];
}

const TASKS_KEY = ['tasks', 'list'] as const;

// Tags come embedded in the same request (one round trip, audit P-01).
async function loadTasks(): Promise<Task[]> {
  const { data, error } = await supabase
    .from('tasks')
    .select('*, task_tags(tags(*))')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(({ task_tags, ...task }) => ({
    ...(task as unknown as Task),
    is_completed: !!task.is_completed,
    tags: ((task_tags ?? []) as unknown as { tags: Tag | null }[])
      .map((tt) => tt.tags)
      .filter((t): t is Tag => !!t),
  }));
}

/** Persist placeholder tags (negative ids) and return the saved set. */
async function saveTags(tags: Tag[]): Promise<Tag[]> {
  const saved: Tag[] = [];
  for (const tag of tags) saved.push(tag.id < 0 ? await createTag(tag.name, tag.color) : tag);
  return saved;
}

const formatDay = (ymd: string) => {
  const d = parseYMD(ymd);
  return format(d, d.getFullYear() === new Date().getFullYear() ? 'EEE d MMM' : 'EEE d MMM yyyy');
};

// Groups that already say when; the row caption would only repeat it.
const GROUP_SAYS_WHEN: TaskGroupKey[] = ['today', 'tomorrow'];

const Tasks = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useToast();
  const ids = useId();

  // The list lives in the query cache: a repeat visit paints at once and refreshes behind it.
  const tasksQuery = useListQuery<Task>(TASKS_KEY, loadTasks);
  const tasks = tasksQuery.data;
  const setTasks = tasksQuery.setData;
  const loading = tasksQuery.isPending;

  const [newText, setNewText] = useState("");
  const [newDue, setNewDue] = useState<Date | undefined>(undefined);
  const [newTags, setNewTags] = useState<Tag[]>([]);

  const [editTask, setEditTask] = useState<Task | null>(null);
  const [editText, setEditText] = useState("");
  const [editDue, setEditDue] = useState<Date | undefined>(undefined);
  const [editTags, setEditTags] = useState<Tag[]>([]);

  const [availableTags, setAvailableTags] = useState<Tag[]>([]);
  // The tag filter is remembered (localStorage listView:tasks:tags); tags since deleted drop out.
  const [selectedTags, setSelectedTags] = useRememberedState<string[]>('listView:tasks:tags', [],
    (v): v is string[] => Array.isArray(v) && v.every((t) => typeof t === 'string'));
  const [tagsLoaded, setTagsLoaded] = useState(false);
  const [showDone, setShowDone] = useState(false);

  const fetchTags = async () => {
    try {
      setAvailableTags(await fetchUserTags());
      setTagsLoaded(true);
    } catch (err) {
      console.error('Failed to fetch tags:', err);
    }
  };
  useEffect(() => { fetchTags(); }, []);
  useEffect(() => {
    if (!tagsLoaded) return;
    const live = selectedTags.filter((n) => availableTags.some((t) => t.name === n));
    if (live.length !== selectedTags.length) setSelectedTags(live);
  }, [tagsLoaded, availableTags, selectedTags, setSelectedTags]);

  // ?new=1 (⌘K "New task") focuses the capture field.
  const newInputRef = useRef<HTMLInputElement>(null);
  const consumedNewParamRef = useRef(false);
  useEffect(() => {
    if (new URLSearchParams(location.search).get('new') !== '1') return;
    if (consumedNewParamRef.current) return;
    consumedNewParamRef.current = true;
    navigate(location.pathname, { replace: true });
    newInputRef.current?.focus();
    newInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  // ?task=ID scrolls to and flashes that task, once per link.
  const highlightedTaskRef = useRef<string | null>(null);
  useEffect(() => {
    const taskIdParam = new URLSearchParams(location.search).get('task');
    if (!taskIdParam || tasks.length === 0) return;
    if (highlightedTaskRef.current === taskIdParam) return;
    const idNum = Number(taskIdParam);
    if (!Number.isFinite(idNum)) return;
    highlightedTaskRef.current = taskIdParam;
    if (tasks.find((t) => t.id === idNum)?.is_completed) setShowDone(true);

    let clearTimer: ReturnType<typeof setTimeout> | undefined;
    const scrollTimer = setTimeout(() => {
      const el = document.querySelector(`#task-${idNum}`) as HTMLElement | null;
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-primary');
      clearTimer = setTimeout(() => el.classList.remove('ring-2', 'ring-primary'), 1500);
    }, 200);
    return () => {
      clearTimeout(scrollTimer);
      if (clearTimer) clearTimeout(clearTimer);
    };
  }, [location.search, tasks]);

  const failed = (what: string) => toast({ title: `Couldn’t ${what}`, description: 'Nothing changed. Try again.', variant: 'destructive' });

  // Insert a task row and attach its tags; returns the saved row.
  const insertTask = async (fields: Pick<Task, 'task_text' | 'due_date' | 'is_pinned' | 'is_completed'> & { created_at?: string }, tags: Tag[]) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) throw new Error('Not signed in');
    const { data, error } = await supabase
      .from('tasks')
      .insert([{ ...fields, due_date: fields.due_date || null, user_id: session.user.id }])
      .select()
      .single();
    if (error) throw error;
    const saved = await saveTags(tags);
    if (saved.length) await setTaskTags(data.id, saved.map((t) => t.id));
    return { ...(data as unknown as Task), is_completed: !!data.is_completed, tags: saved };
  };

  // Add: the row appears at once (a temporary negative id) and the field is ready
  // for the next task; a failure takes the row back and returns the text.
  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = newText.trim();
    if (!text) return;
    const due = newDue ? dateToYMD(newDue) : null;
    const tags = newTags;
    const tempId = -Date.now();
    setTasks((rows) => [{
      id: tempId, user_id: '', task_text: text, is_completed: false, is_pinned: false,
      created_at: new Date().toISOString(), due_date: due, tags,
    }, ...rows]);
    setNewText(''); setNewDue(undefined); setNewTags([]);
    newInputRef.current?.focus();
    try {
      const row = await insertTask({ task_text: text, due_date: due, is_pinned: false, is_completed: false }, tags);
      setTasks((rows) => rows.map((r) => (r.id === tempId ? row : r)));
      if (tags.some((t) => t.id < 0)) fetchTags();
    } catch {
      setTasks((rows) => rows.filter((r) => r.id !== tempId));
      setNewText((cur) => cur || text);
      failed('add the task');
    }
  };

  const patchRemote = async (id: number, fields: Partial<Pick<Task, 'is_completed' | 'is_pinned' | 'task_text' | 'due_date'>>) => {
    const { error } = await supabase.from('tasks').update(fields).eq('id', id);
    if (error) throw error;
  };

  // Ticking flips at once; completing offers Undo, so a mis-tap costs one more tap.
  const handleToggle = async (task: Task, { undo = false } = {}) => {
    const next = !task.is_completed;
    try {
      await optimistic<Task>(qc, TASKS_KEY,
        (rows) => rows.map((t) => (t.id === task.id ? { ...t, is_completed: next } : t)),
        () => patchRemote(task.id, { is_completed: next }));
      if (next && !undo) {
        toast({
          title: 'Task done',
          action: (
            <ToastAction altText="Undo" onClick={() => void handleToggle({ ...task, is_completed: true }, { undo: true })}>
              Undo
            </ToastAction>
          ),
        });
      }
    } catch {
      failed('update the task');
    }
  };

  const handleTogglePin = async (task: Task) => {
    const next = !task.is_pinned;
    try {
      await optimistic<Task>(qc, TASKS_KEY,
        (rows) => rows.map((t) => (t.id === task.id ? { ...t, is_pinned: next } : t)),
        () => patchRemote(task.id, { is_pinned: next }));
    } catch {
      failed(next ? 'pin the task' : 'unpin the task');
    }
  };

  // Delete goes at once; Undo puts it back (a new row with the same text, date, pin and tags).
  const restoreTask = async (task: Task) => {
    setTasks((rows) => [task, ...rows]);
    try {
      const row = await insertTask({
        task_text: task.task_text, due_date: task.due_date ?? null, is_pinned: !!task.is_pinned,
        is_completed: task.is_completed, created_at: task.created_at,
      }, task.tags ?? []);
      setTasks((rows) => rows.map((r) => (r.id === task.id ? row : r)));
    } catch {
      setTasks((rows) => rows.filter((r) => r.id !== task.id));
      failed('restore the task');
    }
  };

  const handleDelete = async (task: Task) => {
    try {
      await optimistic<Task>(qc, TASKS_KEY,
        (rows) => rows.filter((t) => t.id !== task.id),
        async () => {
          const { error } = await supabase.from('tasks').delete().eq('id', task.id);
          if (error) throw error;
        });
      toast({
        title: 'Task deleted',
        action: <ToastAction altText="Undo delete" onClick={() => void restoreTask(task)}>Undo</ToastAction>,
      });
    } catch {
      failed('delete the task');
    }
  };

  const openEdit = (task: Task) => {
    setEditTask(task);
    setEditText(task.task_text);
    setEditTags(task.tags ?? []); // the list query embeds them: no second fetch
    setEditDue(task.due_date ? parseYMD(task.due_date.slice(0, 10)) : undefined);
  };
  const closeEdit = () => setEditTask(null);

  // Save closes the dialog at once and patches the row; a failure puts it back.
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    const task = editTask;
    const text = editText.trim();
    if (!task || !text) return;
    const due = editDue ? dateToYMD(editDue) : null;
    const tags = editTags;
    closeEdit();
    try {
      let saved: Tag[] = tags;
      await optimistic<Task>(qc, TASKS_KEY,
        (rows) => rows.map((t) => (t.id === task.id ? { ...t, task_text: text, due_date: due, tags } : t)),
        async () => {
          await patchRemote(task.id, { task_text: text, due_date: due });
          saved = await saveTags(tags);
          await setTaskTags(task.id, saved.map((t) => t.id));
        });
      if (tags.some((t) => t.id < 0)) {
        setTasks((rows) => rows.map((t) => (t.id === task.id ? { ...t, tags: saved } : t)));
        fetchTags();
      }
    } catch {
      failed('save the task');
    }
  };

  const matchesTags = (task: Task) => {
    if (selectedTags.length === 0) return true;
    const names = task.tags?.map((t) => t.name) || [];
    return selectedTags.every((tag) => names.includes(tag));
  };
  const todayYMD = dateToYMD(new Date());
  const open = tasks.filter((t) => !t.is_completed && matchesTags(t));
  const done = tasks.filter((t) => t.is_completed && matchesTags(t));
  const groups = groupOpenTasks(open, todayYMD);
  const openTotal = tasks.filter((t) => !t.is_completed).length;

  const renderRow = (task: Task, group: TaskGroupKey | 'done') => {
    const pending = task.id < 0;
    const isDone = group === 'done';
    const dueDays = task.due_date ? daysBetween(todayYMD, task.due_date) : null;
    const showDue = !!task.due_date && !isDone && !GROUP_SAYS_WHEN.includes(group as TaskGroupKey);
    return (
      <li key={task.id} id={`task-${task.id}`} className="flex items-start gap-1 pr-2 transition-colors hover:bg-secondary/60 md:pr-4">
        {/* The box is 20 px to see and 44 px to hit (px, not rem: the root font can be 14 px). */}
        <label className="flex h-[44px] w-[44px] shrink-0 cursor-pointer items-center justify-center md:ml-2">
          <Checkbox
            checked={task.is_completed}
            disabled={pending}
            onCheckedChange={() => handleToggle(task)}
            className="h-[20px] w-[20px] rounded-sm"
            aria-label={isDone ? `Mark “${task.task_text}” not done` : `Mark “${task.task_text}” done`}
          />
        </label>
        <button
          type="button"
          onClick={() => openEdit(task)}
          disabled={pending}
          className="min-h-[44px] min-w-0 flex-1 rounded-sm py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className={cn('block break-words text-sm', isDone ? 'text-muted-foreground line-through' : 'text-foreground')}>
            {task.task_text}
          </span>
          {(showDue || (task.tags && task.tags.length > 0)) && (
            <span className="mt-1 flex flex-wrap items-center gap-2">
              {showDue && (
                <span className={cn('text-caption',
                  dueDays === null || dueDays > 0 ? 'text-muted-foreground'
                    : dueDays < 0 ? 'text-destructive' : 'text-warning')}>
                  {dueCaption(task.due_date!, todayYMD, formatDay)}
                </span>
              )}
              {task.tags?.map((tag) => <TagBadge key={tag.id} tag={tag} size="sm" />)}
            </span>
          )}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="mt-1 shrink-0 md:mt-2" disabled={pending} aria-label={`More actions for ${task.task_text}`}>
              <MoreHorizontal className="h-4 w-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!isDone && (
              <DropdownMenuItem onSelect={() => handleTogglePin(task)}>
                {task.is_pinned ? <PinOff className="h-4 w-4" aria-hidden /> : <Pin className="h-4 w-4" aria-hidden />}
                {task.is_pinned ? 'Unpin' : 'Pin to top'}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => openEdit(task)}><Pencil className="h-4 w-4" aria-hidden /> Edit</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => handleDelete(task)} className="text-destructive focus:text-destructive">
              <Trash2 className="h-4 w-4" aria-hidden /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </li>
    );
  };

  return (
    <PageShell
      title="Tasks"
      icon={ListTodo}
      subtitle={loading ? undefined : openTotal === 0 ? 'Nothing to do' : `${openTotal} to do`}
      maxWidth="5xl"
    >
      <div className="space-y-6">
        {/* Capture: type, Enter. The date and tags are there when he wants them. */}
        <form
          onSubmit={handleAdd}
          className="rounded-md border border-border bg-card p-2 focus-within:ring-2 focus-within:ring-ring"
        >
          <div className="flex items-center gap-2">
            <Plus className="ml-2 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <Input
              ref={newInputRef}
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="Add a task"
              aria-label="New task"
              enterKeyHint="done"
              className="h-[44px] border-0 bg-transparent px-2 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
            <div className="w-40">
              <DatePicker date={newDue} setDate={setNewDue} placeholder="Due date" showClear />
            </div>
            <CompactTagSelector selectedTags={newTags} onChange={setNewTags} availableTags={availableTags} maxTags={3} />
            <Button type="submit" size="sm" className="ml-auto" disabled={!newText.trim()}>Add task</Button>
          </div>
        </form>

        {availableTags.length > 0 && (
          <TagFilter availableTags={availableTags} selectedTags={selectedTags} onChange={setSelectedTags} />
        )}

        {loading ? (
          <div className="space-y-2 rounded-md border border-border bg-card p-4" aria-busy="true" aria-label="Loading tasks">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 py-2">
                <Skeleton className="h-5 w-5 rounded-sm" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ))}
          </div>
        ) : tasksQuery.isError && tasks.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-md border border-border bg-card p-4 md:p-6">
            <p className="text-sm text-foreground">Tasks didn’t load.</p>
            <Button variant="outline" onClick={() => tasksQuery.refetch()}>Retry</Button>
          </div>
        ) : tasks.length === 0 ? (
          <div className="rounded-md border border-border bg-card">
            <EmptyState icon={ListTodo} title="Nothing to do" description="Type a task above and press Enter." />
          </div>
        ) : open.length === 0 && done.length === 0 ? (
          <div className="rounded-md border border-border bg-card">
            <EmptyState
              icon={ListTodo}
              title="No tasks with these tags"
              description="No task carries every tag you picked."
              action={<Button variant="outline" onClick={() => setSelectedTags([])}>Clear tags</Button>}
            />
          </div>
        ) : (
          <>
            <section aria-label="To do" className="overflow-hidden rounded-md border border-border bg-card">
              {groups.length === 0 ? (
                <p className="px-4 py-6 text-sm text-muted-foreground md:px-6">Nothing to do.</p>
              ) : groups.map((g) => (
                <div key={g.key}>
                  <h2 className={cn('flex items-baseline gap-2 bg-secondary/40 px-4 py-2 text-caption md:px-6',
                    g.key === 'overdue' ? 'text-destructive' : 'text-muted-foreground')}>
                    {g.label}<span className="tabular-nums text-muted-foreground">{g.tasks.length}</span>
                  </h2>
                  <ul className="divide-y divide-border">{g.tasks.map((t) => renderRow(t, g.key))}</ul>
                </div>
              ))}
            </section>

            {done.length > 0 && (
              <section aria-labelledby={`${ids}-done`} className="overflow-hidden rounded-md border border-border bg-card">
                <h2 id={`${ids}-done`}>
                  <button
                    type="button"
                    onClick={() => setShowDone((v) => !v)}
                    aria-expanded={showDone}
                    className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-foreground transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-6"
                  >
                    Done <span className="tabular-nums text-muted-foreground">{done.length}</span>
                    <ChevronDown className={cn('ml-auto h-4 w-4 text-muted-foreground transition-transform', showDone && 'rotate-180')} aria-hidden />
                  </button>
                </h2>
                {showDone && <ul className="divide-y divide-border border-t border-border">{done.map((t) => renderRow(t, 'done'))}</ul>}
              </section>
            )}
          </>
        )}
      </div>

      <Dialog open={!!editTask} onOpenChange={(o) => { if (!o) closeEdit(); }}>
        <DialogContent>
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <DialogHeader><DialogTitle>Edit task</DialogTitle></DialogHeader>
            <div className="space-y-2">
              <Label htmlFor={`${ids}-text`}>Task</Label>
              <Input id={`${ids}-text`} value={editText} onChange={(e) => setEditText(e.target.value)} autoFocus />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${ids}-due`}>Due date <span className="text-muted-foreground">(optional)</span></Label>
              <div id={`${ids}-due`}>
                <DatePicker date={editDue} setDate={setEditDue} placeholder="No due date" showClear />
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Tags <span className="text-muted-foreground">(optional)</span></p>
              <CompactTagSelector selectedTags={editTags} onChange={setEditTags} availableTags={availableTags} maxTags={3} />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={closeEdit}>Cancel</Button>
              <Button type="submit" disabled={!editText.trim()}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
};

export default Tasks;
