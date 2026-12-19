import { Play } from 'lucide-react';
import { WidgetWrapper } from '../WidgetWrapper';
import type { WidgetProps } from '@/lib/dashboard';

interface MediaItem {
  id: number;
  title: string;
  type: string;
}

interface MediaWidgetProps extends WidgetProps {
  media: MediaItem[];
  onViewAll: () => void;
  onMediaClick: (mediaId: number) => void;
}

export function MediaWidget({
  widget,
  media,
  isLoading,
  onViewAll,
  onMediaClick
}: MediaWidgetProps) {
  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={media.length === 0}
      empty={{ icon: Play, title: 'Nothing in progress' }}
      viewAll={{ onClick: onViewAll }}
    >
      <ul className="-mx-2 space-y-1">
        {media.slice(0, 5).map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onMediaClick(item.id)}
              className="flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-secondary"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{item.title}</span>
              <span className="shrink-0 text-caption text-muted-foreground">{item.type}</span>
            </button>
          </li>
        ))}
      </ul>
    </WidgetWrapper>
  );
}
