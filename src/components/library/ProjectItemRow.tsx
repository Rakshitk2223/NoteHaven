import type { ReactNode } from 'react';
import { Check, Copy, Eye, EyeOff, FileText, KeyRound, MoreHorizontal, Pin, Terminal } from 'lucide-react';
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
  kind, title, text, meta, description, pinned, revealed, copied, onCopy, onToggleReveal, menu,
}: ProjectItemRowProps) {
  const masked = maskSecretsInText(text);
  const hasSecret = masked !== text;
  const KindIcon = kind === 'text' ? (hasSecret ? KeyRound : FileText) : Terminal;

  return (
    <li className="flex items-start gap-3 border-b border-border py-2 pl-4 pr-1 last:border-b-0">
      <KindIcon className="mt-3 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <button
        type="button"
        onClick={onCopy}
        className="min-w-0 flex-1 rounded-sm py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Copy ${title}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium text-foreground">{title}</span>
          {pinned && <Pin className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Pinned" />}
          {meta && <span className="shrink-0 text-caption text-muted-foreground">{meta}</span>}
        </span>
        <code
          className={cn(
            'mt-1 block whitespace-pre-wrap font-mono text-sm text-muted-foreground [overflow-wrap:anywhere]',
            'line-clamp-2 md:line-clamp-none',
          )}
        >
          {revealed ? text : masked}
        </code>
        {description && <span className="mt-1 block text-caption text-muted-foreground">{description}</span>}
      </button>
      <div className="flex shrink-0 items-center">
        {hasSecret && (
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 text-muted-foreground md:h-10 md:w-10"
            onClick={onToggleReveal}
            aria-pressed={revealed}
            aria-label={revealed ? `Hide ${title}` : `Show ${title} for 30 seconds`}
          >
            {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 text-muted-foreground md:h-10 md:w-10"
          onClick={onCopy}
          aria-label={`Copy ${title}`}
        >
          {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11 text-muted-foreground md:h-10 md:w-10"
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
