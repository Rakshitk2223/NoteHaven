import { FileText } from 'lucide-react';
import { WidgetWrapper } from '../WidgetWrapper';
import { sanitizeHtml } from '@/lib/utils';
import { maskPreviewHtml } from '@/lib/secret-mask';
import type { WidgetProps } from '@/lib/dashboard';

interface Note {
  id: number;
  title: string | null;
  updated_at: string;
}

interface NotesWidgetProps extends WidgetProps {
  notes: Note[];
  onViewAll: () => void;
  onNoteClick: (noteId: number) => void;
}

export function NotesWidget({
  widget,
  notes,
  isLoading,
  onViewAll,
  onNoteClick
}: NotesWidgetProps) {
  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={notes.length === 0}
      empty={{ icon: FileText, title: 'No notes yet' }}
      viewAll={{ onClick: onViewAll }}
    >
      <ul className="-mx-2 space-y-1">
        {notes.slice(0, 5).map((note) => (
          <li key={note.id}>
            <button
              type="button"
              onClick={() => onNoteClick(note.id)}
              className="flex min-h-11 touch:min-h-[44px] w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-secondary"
            >
              <span
                className="min-w-0 flex-1 truncate text-sm font-medium text-foreground"
                dangerouslySetInnerHTML={{ __html: maskPreviewHtml(sanitizeHtml(note.title || 'Untitled')) }}
              />
              <span className="shrink-0 text-caption text-muted-foreground">
                {new Date(note.updated_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </WidgetWrapper>
  );
}
