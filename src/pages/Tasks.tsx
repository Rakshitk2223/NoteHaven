import { useState, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Plus, Trash2, Pin, Pencil, ListTodo } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/DatePicker";
import { Skeleton } from "@/components/ui/skeleton";
import { motion } from "framer-motion";
import { PageShell } from "@/components/PageShell";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/components/ui/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { dateToYMD, parseYMD, formatDateForDisplay } from "@/lib/date-utils";
import { CompactTagSelector } from "@/components/CompactTagSelector";
import { TagBadge } from "@/components/TagBadge";
import { TagFilter } from "@/components/TagFilter";
import { fetchUserTags, fetchTaskTags, setTaskTags, createTag, type Tag } from "@/lib/tags";
import { quoted } from '@/components/confirm-copy';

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

/**
 * Whole days from today to a `YYYY-MM-DD` due date, in local time.
 * Negative = overdue, 0 = today.
 */
function daysUntilDue(due: string): number {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((parseYMD(due.slice(0, 10)).getTime() - today.getTime()) / 86_400_000);
}

/** Due today is not overdue — it used to render in the same alarming red. */
function dueDateClass(due: string): string {
  const d = daysUntilDue(due);
  if (d < 0) return 'text-xs font-medium text-destructive';
  if (d === 0) return 'text-xs font-medium text-warning';
  return 'text-xs font-medium text-muted-foreground';
}

function dueDateLabel(due: string): string {
  const d = daysUntilDue(due);
  if (d === 0) return 'Due today';
  if (d === 1) return 'Due tomorrow';
  if (d === -1) return 'Overdue by 1 day';
  if (d < 0) return `Overdue by ${Math.abs(d)} days`;
  return `Due ${formatDateForDisplay(due)}`;
}

const Tasks = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [tasks, setTasks] = useState<Task[]>([]);
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const addingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [newTaskText, setNewTaskText] = useState("");
  const [newTaskDue, setNewTaskDue] = useState<string>("");
  const [newTaskDueObj, setNewTaskDueObj] = useState<Date | undefined>(undefined);
  const [editTask, setEditTask] = useState<Task | null>(null);
  const [editText, setEditText] = useState("");
  const [editDue, setEditDue] = useState("");
  const [editDueObj, setEditDueObj] = useState<Date | undefined>(undefined);
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: number | null }>({ open: false, id: null });
  
  // Tags state
  const [availableTags, setAvailableTags] = useState<Tag[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [newTaskTags, setNewTaskTags] = useState<Tag[]>([]);
  const [editTaskTags, setEditTaskTags] = useState<Tag[]>([]);

  // Load tags when editing a task.
  //
  // This used to hold an AbortController whose signal was never passed to
  // anything — fetchTaskTags() takes no signal, so nothing was ever aborted and
  // the AbortError branch was unreachable (audit DEAD-04). A per-effect
  // `cancelled` flag does the actual job: ignore a late response once the
  // selected task has changed or the component unmounted.
  useEffect(() => {
    if (!editTask?.id) {
      setEditTaskTags([]);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const tags = await fetchTaskTags(editTask.id);
        if (!cancelled) setEditTaskTags(tags);
      } catch (err) {
        if (!cancelled) console.error('Failed to load task tags:', err);
      }
    })();

    return () => { cancelled = true; };
  }, [editTask]);

  // Fetch tasks on component mount
  useEffect(() => {
    fetchTasks();
    fetchTags();
  }, []);

  const fetchTags = async () => {
    try {
      const tags = await fetchUserTags();
      setAvailableTags(tags);
    } catch (err) {
      console.error('Failed to fetch tags:', err);
    }
  };

  // Scroll to and flash the task named by ?task=ID, once per link. The timers
  // used to be left dangling on unmount, and the highlight re-fired on every
  // subsequent state change because `tasks` is in the dependency list.
  // ?new=1 (command palette "New Task") focuses the inline add field — Tasks
  // creates from that form, not a dialog, so focusing it IS the new-task action.
  const newTaskInputRef = useRef<HTMLInputElement>(null);
  const consumedNewParamRef = useRef(false);
  useEffect(() => {
    // Deferred until the fetch settles: the field is disabled while loading and
    // a disabled input silently refuses focus.
    if (loading) return;
    if (new URLSearchParams(location.search).get('new') !== '1') return;
    if (consumedNewParamRef.current) return;
    consumedNewParamRef.current = true;
    navigate(location.pathname, { replace: true });
    newTaskInputRef.current?.focus();
    newTaskInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, loading]);

  const highlightedTaskRef = useRef<string | null>(null);
  useEffect(() => {
    const taskIdParam = new URLSearchParams(location.search).get('task');
    if (!taskIdParam || tasks.length === 0) return;
    if (highlightedTaskRef.current === taskIdParam) return;
    const idNum = Number(taskIdParam);
    if (!Number.isFinite(idNum)) return;
    highlightedTaskRef.current = taskIdParam;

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

  // quiet: refresh after an add without turning the list into skeletons (and
  // without disabling the input, which threw focus away between tasks).
  const fetchTasks = async ({ quiet = false }: { quiet?: boolean } = {}) => {
    try {
      if (!quiet) setLoading(true);
      setError(null);
      
      // Tags come embedded in the same request. This used to be a second, sequential
      // round trip (`task_tags … .in('task_id', <every id>)`), which also grew the URL
      // with every task and silently dropped tags when it failed (audit P-01).
      const { data, error } = await supabase
        .from('tasks')
        .select('*, task_tags(tags(*))')
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false });

      if (error) {
        throw error;
      }

      const loaded: Task[] = (data || []).map(({ task_tags, ...task }) => ({
        ...task,
        tags: ((task_tags ?? []) as unknown as { tags: Tag | null }[])
          .map((tt) => tt.tags)
          .filter((t): t is Tag => !!t),
      }));

      setTasks(loaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch tasks');
    } finally {
      setLoading(false);
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!newTaskText.trim() || addingRef.current) return;
    addingRef.current = true;

    try {
      // Get the current authenticated user
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      
      if (!user) {
        throw new Error('User not authenticated');
      }

      const { data: newTask, error } = await supabase
        .from('tasks')
        .insert([{ task_text: newTaskText.trim(), user_id: user.id, due_date: newTaskDue || null }])
        .select()
        .single();

      if (error) {
        throw error;
      }

      // Save tags for the new task
      if (newTaskTags.length > 0 && newTask) {
        const tagsToSave: Tag[] = [];
        for (const tag of newTaskTags) {
          if (tag.id < 0) {
            const created = await createTag(tag.name, tag.color);
            tagsToSave.push(created);
          } else {
            tagsToSave.push(tag);
          }
        }
        await setTaskTags(newTask.id, tagsToSave.map(t => t.id));
      }

      setNewTaskText("");
      setNewTaskDue("");
      setNewTaskDueObj(undefined);
      setNewTaskTags([]);
      fetchTasks({ quiet: true });
      fetchTags(); // Refresh available tags
      toast({ title: 'Task added' });
    } catch (err) {
      toast({ title: 'Error', description: 'Failed to add task. Please try again.', variant: 'destructive' });
    } finally {
      addingRef.current = false;
    }
  };

  // The box flips on tap; the write follows, and a failure flips it back.
  // Completing offers Undo, so a mis-tap on the phone costs one more tap.
  const handleToggleTask = async (taskId: number, currentStatus: boolean, { undo = false } = {}) => {
    const next = !currentStatus;
    const setCompleted = (value: boolean) =>
      setTasks(prev => prev.map(task => task.id === taskId ? { ...task, is_completed: value } : task));
    setCompleted(next);
    try {
      const { error } = await supabase
        .from('tasks')
        .update({ is_completed: next })
        .eq('id', taskId);

      if (error) {
        throw error;
      }
      if (next && !undo) {
        toast({
          title: 'Task done',
          action: (
            <ToastAction altText="Undo" onClick={() => void handleToggleTask(taskId, true, { undo: true })}>
              Undo
            </ToastAction>
          ),
        });
      }
    } catch (err) {
      setCompleted(currentStatus);
      toast({ title: 'Error', description: 'Failed to update task. Please try again.', variant: 'destructive' });
    }
  };

  const handleTogglePin = async (task: Task) => {
    try {
      const { error } = await supabase
        .from('tasks')
        .update({ is_pinned: !task.is_pinned })
        .eq('id', task.id);

      if (error) throw error;

      setTasks(prev => prev.map(t => t.id === task.id ? { ...t, is_pinned: !task.is_pinned } : t));
    } catch (err) {
      toast({ title: 'Error', description: 'Failed to update pin status.', variant: 'destructive' });
    }
  };

  const handleDeleteTask = async () => {
    const taskId = deleteConfirm.id;
    if (!taskId) return;

    try {
      const { error } = await supabase
        .from('tasks')
        .delete()
        .eq('id', taskId);

      if (error) {
        throw error;
      }

      // Remove the task from the local state immediately
      setTasks(prev => prev.filter(task => task.id !== taskId));
      toast({ title: 'Deleted', description: 'Task deleted successfully' });
    } catch (err) {
      toast({ title: 'Error', description: 'Failed to delete task', variant: 'destructive' });
    } finally {
      setDeleteConfirm({ open: false, id: null });
    }
  };

  // Open the edit dialog seeded from the task.
  //
  // The DatePicker is driven by `editDueObj`, which the old inline handlers
  // never set — so an existing due date showed as "No due date", and whatever
  // date you last picked leaked into the next task you opened.
  const openEdit = (task: Task) => {
    setEditTask(task);
    setEditText(task.task_text);
    setEditDue(task.due_date || '');
    setEditDueObj(task.due_date ? parseYMD(task.due_date.slice(0, 10)) : undefined);
  };

  const closeEdit = () => {
    setEditTask(null);
    setEditTaskTags([]);
    setEditDue('');
    setEditDueObj(undefined);
  };

  // Filter tasks by selected tags
  const filterTasksByTags = (taskList: Task[]) => {
    if (selectedTags.length === 0) return taskList;
    return taskList.filter(task => {
      const taskTagNames = task.tags?.map(t => t.name) || [];
      return selectedTags.every(tag => taskTagNames.includes(tag));
    });
  };

  // To do: pinned first, then by due date (overdue at the top, the Launcher's
  // "due today" right after), then undated tasks newest first (server order).
  const byDue = (a: Task, b: Task) => {
    const ad = a.due_date?.slice(0, 10) ?? '';
    const bd = b.due_date?.slice(0, 10) ?? '';
    if (ad && bd) return ad.localeCompare(bd);
    return ad ? -1 : bd ? 1 : 0;
  };
  const todoTasks = filterTasksByTags(tasks.filter(task => !task.is_completed))
    .sort((a, b) => ((b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0)) || byDue(a, b));
  const completedTasks = filterTasksByTags(tasks.filter(task => task.is_completed)).sort((a,b) => (b.is_pinned?1:0) - (a.is_pinned?1:0));

  return (
    <PageShell title="Tasks" icon={ListTodo} subtitle={`${todoTasks.length} to do · ${completedTasks.length} done`} maxWidth="5xl">
            {error && (
              <div className="mb-4 p-4 bg-destructive/10 border border-destructive/20 rounded-lg text-destructive">
                {error}
              </div>
            )}

            {/* Tag Filter */}
            {availableTags.length > 0 && (
              <div className="mb-4">
                <TagFilter
                  availableTags={availableTags}
                  selectedTags={selectedTags}
                  onChange={setSelectedTags}
                />
              </div>
            )}

            {/* Add Task Form */}
            <div className="mb-8">
              <form onSubmit={handleAddTask} className="space-y-3">
                <div className="flex flex-col sm:flex-row gap-3">
                  <Input
                    ref={newTaskInputRef}
                    value={newTaskText}
                    onChange={(e) => setNewTaskText(e.target.value)}
                    placeholder="Add a new task..."
                    className="flex-1"
                    disabled={loading}
                  />
                  <div className="w-full sm:w-48">
                    <DatePicker
                      date={newTaskDueObj}
                      setDate={(d) => { setNewTaskDueObj(d); setNewTaskDue(d ? dateToYMD(d) : ''); }}
                      placeholder="Due date"
                      showClear={true}
                    />
                  </div>
                  <Button type="submit" disabled={!newTaskText.trim() || loading} className="w-full sm:w-auto whitespace-nowrap">
                    <Plus className="h-4 w-4 mr-2" />
                    Add Task
                  </Button>
                </div>
                {/* Tags */}
                <div className="mt-2">
                  <CompactTagSelector
                    selectedTags={newTaskTags}
                    onChange={setNewTaskTags}
                    availableTags={availableTags}
                    maxTags={3}
                  />
                </div>
              </form>
            </div>

            {loading ? (
              <div className="zen-card p-6 space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="p-4 border rounded-md">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-5 w-5 rounded-sm" />
                      <Skeleton className="h-4 w-2/3" />
                    </div>
                  </div>
                ))}
              </div>
            ) : tasks.length === 0 ? (
              <div className="zen-card p-4 sm:p-8">
                <EmptyState
                  icon={ListTodo}
                  title="No tasks yet"
                  description="Add your first task using the field above to get started."
                />
              </div>
            ) : todoTasks.length === 0 && completedTasks.length === 0 ? (
              <div className="zen-card p-4 sm:p-8">
                <EmptyState
                  icon={ListTodo}
                  title="No tasks match these tags"
                  description="No task carries every tag you've selected. Clear a tag to widen the search."
                  action={
                    <Button variant="secondary" onClick={() => setSelectedTags([])}>
                      Clear tag filter
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="space-y-8">
                {/* To-Do Section */}
                <div>
                  <h2 className="text-xl font-semibold text-foreground mb-4">
                    To-Do ({todoTasks.length})
                  </h2>
                  {todoTasks.length === 0 ? (
                    <div className="zen-card p-6 text-center">
                      <p className="text-muted-foreground">No tasks to do. Great job!</p>
                    </div>
                  ) : (
                    <motion.div
                      className="space-y-2"
                      initial="hidden"
                      animate="show"
                      variants={{ 
                        hidden: { opacity: 0 }, 
                        show: { 
                          opacity: 1, 
                          transition: { 
                            staggerChildren: 0.04,
                            delayChildren: 0.08
                          } 
                        } 
                      }}
                    >
                      {todoTasks.map((task) => (
                        <motion.div
                          key={task.id}
                          id={`task-${task.id}`}
                          className="zen-card p-3 sm:p-4 flex items-start gap-2 sm:gap-3 zen-shadow hover:zen-shadow-lg transition-all duration-200 ease-out group"
                          variants={{ 
                            hidden: { opacity: 0, x: -12, scale: 0.97 }, 
                            show: { 
                              opacity: 1, 
                              x: 0, 
                              scale: 1,
                              transition: {
                                duration: 0.3,
                                ease: [0.4, 0, 0.2, 1]
                              }
                            } 
                          }}
                          whileHover={{ scale: 1.005, transition: { duration: 0.15 } }}
                        >
                          <Checkbox
                            checked={task.is_completed}
                            onCheckedChange={() => handleToggleTask(task.id, task.is_completed)}
                            className="flex-shrink-0 mt-0.5 touch-manipulation"
                          />
                          <div className="flex-1 text-foreground flex flex-col gap-1 min-w-0">
                            <span className="flex items-center gap-2 break-words">
                              {task.is_pinned && <Pin className="h-3 w-3 text-foreground flex-shrink-0" />}
                              <span className="break-words">{task.task_text}</span>
                            </span>
                            {task.due_date && (
                              <span className={dueDateClass(task.due_date)}>
                                {dueDateLabel(task.due_date)}
                              </span>
                            )}
                            {/* Tags (show on hover) */}
                            {task.tags && task.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1 opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                                {task.tags.map(tag => (
                                  <TagBadge key={tag.id} tag={tag} size="sm" />
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-0.5 sm:gap-1 flex-shrink-0">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleTogglePin(task)}
                              className={"h-8 w-8 p-0 text-muted-foreground hover:text-foreground touch-manipulation" + (task.is_pinned ? ' text-foreground' : '')}
                              title={task.is_pinned ? 'Unpin' : 'Pin'}
                            >
                              <Pin className={`h-4 w-4 ${task.is_pinned ? 'fill-current' : ''}`} />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openEdit(task)}
                              className="h-8 w-8 p-0 touch-manipulation"
                              title="Edit"
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setDeleteConfirm({ open: true, id: task.id })}
                              className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10 touch-manipulation"
                              title="Delete"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </motion.div>
                      ))}
                    </motion.div>
                  )}
                </div>

                {/* Completed Section */}
                {completedTasks.length > 0 && (
                  <div>
                    <h2 className="text-xl font-semibold text-foreground mb-4">
                      Completed ({completedTasks.length})
                    </h2>
                    <motion.div
                      className="space-y-2"
                      initial="hidden"
                      animate="show"
                      variants={{ 
                        hidden: { opacity: 0 }, 
                        show: { 
                          opacity: 1, 
                          transition: { 
                            staggerChildren: 0.04,
                            delayChildren: 0.08
                          } 
                        } 
                      }}
                    >
                      {completedTasks.map((task) => (
                        <motion.div
                          key={task.id}
                          id={`task-${task.id}`}
                          className="zen-card p-4 flex items-center gap-3 zen-shadow hover:zen-shadow-lg transition-all duration-200 ease-out opacity-75 group"
                          variants={{ 
                            hidden: { opacity: 0, x: -12, scale: 0.97 }, 
                            show: { 
                              opacity: 0.75, 
                              x: 0, 
                              scale: 1,
                              transition: {
                                duration: 0.3,
                                ease: [0.4, 0, 0.2, 1]
                              }
                            } 
                          }}
                          whileHover={{ scale: 1.005, transition: { duration: 0.15 } }}
                        >
                          <Checkbox
                            checked={task.is_completed}
                            onCheckedChange={() => handleToggleTask(task.id, task.is_completed)}
                            className="flex-shrink-0"
                          />
                          <div className="flex-1 text-foreground line-through text-muted-foreground flex flex-col gap-1">
                            <span className="flex items-center gap-2">
                              {task.is_pinned && <Pin className="h-3 w-3" />}
                              {task.task_text}
                            </span>
                            {task.due_date && (
                              <span className="text-xs">Due {formatDateForDisplay(task.due_date)}</span>
                            )}
                            {/* Tags (show on hover) */}
                            {task.tags && task.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1 opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                                {task.tags.map(tag => (
                                  <TagBadge key={tag.id} tag={tag} size="sm" />
                                ))}
                              </div>
                            )}
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleTogglePin(task)}
                            className={"text-muted-foreground hover:text-foreground" + (task.is_pinned ? ' text-foreground' : '')}
                          >
                            <Pin className={`h-4 w-4 ${task.is_pinned ? 'fill-current' : ''}`} />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openEdit(task)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDeleteConfirm({ open: true, id: task.id })}
                            className="text-destructive hover:text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </motion.div>
                      ))}
                    </motion.div>
                  </div>
                )}
              </div>
            )}
      <Dialog open={!!editTask} onOpenChange={(o) => { if (!o) closeEdit(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Task</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <label className="text-sm font-medium">Task Text</label>
              <Input value={editText} onChange={e => setEditText(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium">Due Date</label>
              <DatePicker
                date={editDueObj}
                setDate={(d) => { setEditDueObj(d); setEditDue(d ? dateToYMD(d) : ''); }}
                placeholder="No due date"
                showClear={true}
              />
            </div>
            {/* Tags */}
            <div className="space-y-1">
              <label className="text-sm font-medium">Tags</label>
              <CompactTagSelector
                selectedTags={editTaskTags}
                onChange={setEditTaskTags}
                availableTags={availableTags}
                maxTags={3}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={closeEdit}>Cancel</Button>
              <Button size="sm" disabled={!editText.trim()} onClick={async () => {
                if (!editTask) return;
                try {
                  const { error } = await supabase.from('tasks').update({ task_text: editText.trim(), due_date: editDue || null }).eq('id', editTask.id);
                  if (error) throw error;
                  
                  // Save tags
                  if (editTaskTags.length > 0) {
                    const tagsToSave: Tag[] = [];
                    for (const tag of editTaskTags) {
                      if (tag.id < 0) {
                        const created = await createTag(tag.name, tag.color);
                        tagsToSave.push(created);
                      } else {
                        tagsToSave.push(tag);
                      }
                    }
                    await setTaskTags(editTask.id, tagsToSave.map(t => t.id));
                  } else {
                    await setTaskTags(editTask.id, []);
                  }
                  
                  setTasks(prev => prev.map(t => t.id === editTask.id ? { ...t, task_text: editText.trim(), due_date: editDue || null, tags: editTaskTags } : t));
                  closeEdit();
                  fetchTags();
                  toast({ title: 'Task updated', description: 'Your task changes have been saved.' });
                } catch (e) {
                  const message = e instanceof Error ? e.message : 'Failed to update task.';
                  toast({ title: 'Error', description: message, variant: 'destructive' });
                }
              }}>Save</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      
      <ConfirmDialog
        open={deleteConfirm.open}
        onOpenChange={(open) => setDeleteConfirm({ open, id: null })}
        onConfirm={handleDeleteTask}
        title="Delete Task"
        description={`Delete the task ${quoted(tasks.find((t) => t.id === deleteConfirm.id)?.task_text, 'this task')}? This action cannot be undone.`}
      />
    </PageShell>
  );
};

export default Tasks;
