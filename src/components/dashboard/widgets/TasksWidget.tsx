import { CheckCircle2 } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { WidgetWrapper } from '../WidgetWrapper';
import type { WidgetProps } from '@/lib/dashboard';

interface Task {
  id: number;
  task_text: string;
  is_completed: boolean;
}

interface TasksWidgetProps extends WidgetProps {
  tasks: Task[];
  onTaskComplete: (taskId: number) => void;
  onTaskClick: (taskId: number) => void;
  /** Real number of open tasks. `tasks` is only the first 10, so its length
   *  read "10 pending" with 11 open (UX-47). */
  pendingCount?: number;
}

export function TasksWidget({
  widget,
  tasks,
  isLoading,
  loadError,
  onRetry,
  onTaskComplete,
  onTaskClick,
  pendingCount
}: TasksWidgetProps) {
  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={tasks.length === 0}
      loadError={loadError}
      onRetry={onRetry}
      empty={{ icon: CheckCircle2, title: 'No open tasks' }}
    >
      <p className="mb-2 text-caption text-muted-foreground">{pendingCount ?? tasks.length} open</p>

      <ul className="space-y-1">
        {tasks.slice(0, 5).map((task) => (
          <li key={task.id} className="flex min-h-11 touch:min-h-[44px] items-center rounded-md hover:bg-secondary">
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
              className="min-w-0 flex-1 truncate py-2 touch:min-h-[44px] pr-2 text-left text-sm text-foreground"
              onClick={() => onTaskClick(task.id)}
              title={task.task_text}
            >
              {task.task_text}
            </button>
          </li>
        ))}
      </ul>
    </WidgetWrapper>
  );
}
