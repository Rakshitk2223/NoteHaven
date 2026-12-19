import type { ReactNode } from 'react';
import { Check, Copy, Eye, EyeOff, FileText, KeyRound, MoreHorizontal, Pin, Star, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { maskSecretsInText } from '@/lib/secret-mask';
import type { ProjectItemKind } from '@/lib/project-items';
import { cn } from '@/lib/utils';

interface ProjectItemRowProps {
  kind: ProjectItemKind;
  title: string;
  text: string;
  /** Small muted words after the title: a category, or the project while searching. */
  meta?: string | null;
  description?: string | null;
  pinned?: boolean;
  favorite?: boolean;
  /** Under the text, outside the copy target (tags). */
  footer?: ReactNode;
  /** For deep links that scroll to and highlight the row. */
  id?: string;
  revealed: boolean;
  copied: boolean;
  onCopy: () => void;
  onToggleReveal: () => void;
  /** DropdownMenuItems for the row's ⋯ menu. */
  menu: ReactNode;
}

/**
 * One Library row: tap anywhere on the text to copy. Commands wrap to two lines on a
 * phone and show in full from the iPad up; anything secret-looking is masked until
 * Show (the copy is always the real text).
 */
export function ProjectItemRow({
  kind, title, text, meta, description, pinned, favorite, footer, id, revealed, copied, onCopy, onToggleReveal, menu,
}: ProjectItemRowProps) {
  const masked = maskSecretsInText(text);
  const hasSecret = masked !== text;
  const KindIcon = kind === 'text' ? (hasSecret ? KeyRound : FileText) : Terminal;
  // Display only: a text that starts with blank lines showed an empty first line.
  const shown = (revealed ? text : masked).replace(/^(?:[ \t]*\n)+/, '');

  return (
    <li id={id} className="flex items-start gap-3 border-b border-border py-2 pl-4 pr-1 transition-shadow last:border-b-0">
      <KindIcon className="mt-3 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="relative min-w-0 flex-1">
      <button
        type="button"
        onClick={onCopy}
        className="flex w-full min-w-0 items-start gap-2 rounded-sm py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Copy ${title}`}
      >
        {/* Room for Show, which sits over this column so the copy cue keeps one x on every row. */}
        <span className={cn('block min-w-0 flex-1', hasSecret && 'pr-10 touch:pr-11')}>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium text-foreground">{title}</span>
          {pinned && <Pin className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Pinned" />}
          {favorite && <Star className="h-3 w-3 shrink-0 fill-current text-warning" aria-label="Favorite" />}
          {meta && <span className="shrink-0 text-caption text-muted-foreground">{meta}</span>}
        </span>
        <code
          className={cn(
            'mt-1 block whitespace-pre-wrap font-mono text-sm text-muted-foreground [overflow-wrap:anywhere]',
            // Commands show in full from the iPad up; saved text can be paragraphs, so it stays at 3 lines.
            kind === 'text' ? 'line-clamp-3' : 'line-clamp-2 md:line-clamp-none',
          )}
        >
          {shown}
        </code>
        {description && <span className="mt-1 block text-caption text-muted-foreground">{description}</span>}
        </span>
        {/* The copy cue: part of the row's one tap target, not a second button. */}
        <span className="flex h-[40px] w-[40px] shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
          {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
        </span>
      </button>
      {footer && <div className="pb-1 pr-12">{footer}</div>}
      {hasSecret && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute right-[40px] top-1 text-muted-foreground"
          onClick={onToggleReveal}
          aria-pressed={revealed}
          aria-label={revealed ? `Hide ${title}` : `Show ${title} for 30 seconds`}
        >
          {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </Button>
      )}
      </div>
      <div className="flex shrink-0 items-center">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground"
              aria-label={`More actions for ${title}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">{menu}</DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}
