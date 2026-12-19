import { Pin } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { WidgetWrapper } from '../WidgetWrapper';
import { sanitizeHtml } from '@/lib/utils';
import type { WidgetProps } from '@/lib/dashboard';

interface PinnedItem {
  id: number;
  type: 'note' | 'task' | 'prompt';
  title: string;
  updated_at?: string;
}

interface PinnedWidgetProps extends WidgetProps {
  items: PinnedItem[];
  onItemClick: (item: PinnedItem) => void;
}

const typeLabels: Record<PinnedItem['type'], string> = {
  note: 'Note',
  task: 'Task',
  prompt: 'Prompt'
};

export function PinnedWidget({
  widget,
  items,
  isLoading,
  onItemClick
}: PinnedWidgetProps) {
  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={items.length === 0}
      empty={{ icon: Pin, title: 'Nothing pinned', description: 'Pin a note, task or prompt to keep it here.' }}
    >
      <ul className="-mx-2 space-y-1">
        {items.slice(0, 6).map((item) => (
          <li key={`${item.type}-${item.id}`}>
            <button
              type="button"
              onClick={() => onItemClick(item)}
              className="flex min-h-11 touch:min-h-[44px] w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-secondary"
            >
              <Badge variant="neutral" className="shrink-0">
                {typeLabels[item.type]}
              </Badge>
              <span
                className="min-w-0 flex-1 truncate text-sm text-foreground"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(item.title) }}
              />
            </button>
          </li>
        ))}
      </ul>
    </WidgetWrapper>
  );
}
