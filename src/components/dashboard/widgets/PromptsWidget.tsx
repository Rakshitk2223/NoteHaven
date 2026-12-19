import { Star } from 'lucide-react';
import { WidgetWrapper } from '../WidgetWrapper';
import type { WidgetProps } from '@/lib/dashboard';

interface Prompt {
  id: number;
  title: string;
}

interface PromptsWidgetProps extends WidgetProps {
  prompts: Prompt[];
  onViewAll: () => void;
  /** Opens one prompt. Falls back to the full list if not supplied. */
  onPromptClick?: (id: number) => void;
}

export function PromptsWidget({
  widget,
  prompts,
  isLoading,
  onViewAll,
  onPromptClick
}: PromptsWidgetProps) {
  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={prompts.length === 0}
      empty={{ icon: Star, title: 'No favourite saved text yet' }}
      viewAll={{ onClick: onViewAll }}
    >
      <ul className="-mx-2 space-y-1">
        {prompts.slice(0, 5).map((prompt) => (
          <li key={prompt.id}>
            <button
              type="button"
              onClick={() => (onPromptClick ? onPromptClick(prompt.id) : onViewAll())}
              className="flex min-h-11 touch:min-h-[44px] w-full items-center rounded-md px-2 py-2 text-left transition-colors hover:bg-secondary"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{prompt.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </WidgetWrapper>
  );
}
