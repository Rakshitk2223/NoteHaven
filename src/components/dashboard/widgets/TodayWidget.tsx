import { AlertCircle, Sun } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { WidgetWrapper } from '../WidgetWrapper';
import type { WidgetProps } from '@/lib/dashboard';
import { EVENT_DOT_CLASS } from '@/lib/calendar';
import { dateToYMD } from '@/lib/date-utils';
import { cn } from '@/lib/utils';

interface Task {
  id: number;
  task_text: string;
  is_completed: boolean;
  due_date?: string | null;
}

interface DashboardCalendarEvent {
  date: string;
  type: 'task' | 'birthday' | 'subscription' | 'countdown';
  label: string;
}

interface TodayWidgetProps extends WidgetProps {
  events: DashboardCalendarEvent[];
  tasks: Task[];
  onTaskComplete: (taskId: number) => void;
  onNavigate: (path: string) => void;
}

const TYPE_LABEL: Record<DashboardCalendarEvent['type'], string> = {
  task: 'Task',
  birthday: 'Birthday',
  subscription: 'Renewal',
  countdown: 'Countdown',
};

const TYPE_ROUTE: Record<DashboardCalendarEvent['type'], string> = {
  task: '/tasks',
  birthday: '/birthdays',
  subscription: '/subscriptions',
  // Countdowns have no page: this opens the Countdowns widget (Dashboard ?show=).
  countdown: '/dashboard?show=countdowns',
};

/**
 * Today — one glance at everything that needs attention right now:
 * overdue tasks, plus today's due tasks, birthdays, renewals and countdowns.
 */
export function TodayWidget({ widget, isLoading, loadError, onRetry, events, tasks, onTaskComplete, onNavigate }: TodayWidgetProps) {
  const todayYMD = dateToYMD(new Date());

  const overdueTasks = tasks.filter(
    (t) => !t.is_completed && t.due_date && t.due_date.slice(0, 10) < todayYMD,
  );
  const dueTodayTasks = tasks.filter(
    (t) => !t.is_completed && t.due_date && t.due_date.slice(0, 10) === todayYMD,
  );
  // Non-task happenings today (tasks render with a live checkbox instead).
  const todayEvents = events.filter((e) => e.date === todayYMD && e.type !== 'task');

  const isEmpty = overdueTasks.length === 0 && dueTodayTasks.length === 0 && todayEvents.length === 0;

  const TaskRow = ({ task, overdue }: { task: Task; overdue?: boolean }) => (
    <li className="flex min-h-11 touch:min-h-[44px] items-center rounded-md hover:bg-secondary">
      {/* The label is the 44 px tap area; the box itself stays 16 px. */}
      <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center touch:h-[44px] touch:w-[44px]">
        <Checkbox
          checked={false}
          onCheckedChange={() => onTaskComplete(task.id)}
          aria-label={`Complete ${task.task_text}`}
        />
      </label>
      <button
        type="button"
        className="min-w-0 flex-1 truncate py-2 touch:min-h-[44px] text-left text-sm"
        onClick={() => onNavigate(`/tasks?task=${task.id}`)}
        title={task.task_text}
      >
        {task.task_text}
      </button>
      {overdue && (
        <span className="flex shrink-0 items-center gap-1 pr-2 text-caption text-destructive">
          <AlertCircle className="h-3 w-3" aria-hidden /> Overdue
        </span>
      )}
    </li>
  );

  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={isEmpty}
      loadError={loadError}
      onRetry={onRetry}
      empty={{ icon: Sun, title: 'Nothing due today' }}
    >
      <p className="mb-2 text-caption text-muted-foreground">
        {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
      </p>

      <ul className="space-y-1">
        {overdueTasks.slice(0, 4).map((task) => (
          <TaskRow key={`o-${task.id}`} task={task} overdue />
        ))}
        {dueTodayTasks.slice(0, 5).map((task) => (
          <TaskRow key={`t-${task.id}`} task={task} />
        ))}
        {todayEvents.slice(0, 6).map((event, i) => (
          <li key={`${event.type}-${i}`}>
            <button
              type="button"
              onClick={() => onNavigate(TYPE_ROUTE[event.type])}
              className="flex min-h-11 touch:min-h-[44px] w-full items-center gap-3 rounded-md px-4 text-left transition-colors hover:bg-secondary"
            >
              <span className={cn('h-2 w-2 shrink-0 rounded-full', EVENT_DOT_CLASS[event.type])} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm">{event.label}</span>
              <span className="shrink-0 text-caption text-muted-foreground">{TYPE_LABEL[event.type]}</span>
            </button>
          </li>
        ))}
      </ul>
    </WidgetWrapper>
  );
}
