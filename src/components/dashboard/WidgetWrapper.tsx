import { type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { DashboardWidget } from '@/lib/dashboard';

interface WidgetWrapperProps {
  widget: DashboardWidget;
  isLoading?: boolean;
  children: React.ReactNode;
  /** The empty state: a quiet line with its icon, and a caption if it helps. */
  empty?: { icon: LucideIcon; title: string; description?: string };
  isEmpty?: boolean;
  /** Shown in place of the empty state when the data didn't load. */
  loadError?: boolean;
  /** Retry for a failed load; without it the error says to reload the page. */
  onRetry?: () => void;
  /** The header's one link out ("View all", "Calendar"): a ghost button, right-aligned. */
  viewAll?: { onClick: () => void; label?: string };
  /** Anything else for the header's right side (Countdowns' Add). */
  action?: React.ReactNode;
  className?: string;
}

export function WidgetWrapper({
  widget,
  isLoading,
  children,
  empty,
  isEmpty,
  loadError,
  onRetry,
  viewAll,
  action,
  className
}: WidgetWrapperProps) {
  if (isLoading) {
    return (
      <div className={cn('zen-card flex flex-col overflow-hidden', className)}>
        <div className="flex h-14 items-center gap-2 border-b border-border px-4 md:px-6">
          <Skeleton className="h-5 w-32" />
        </div>
        <div className="space-y-3 p-4 md:p-6">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
    );
  }

  return (
    <div className={cn('zen-card flex h-full flex-col overflow-hidden', className)}>
      <div className="flex h-14 items-center gap-2 border-b border-border px-4 md:px-6">
        <h2 className="flex-1 truncate text-h2 text-foreground">{widget.title}</h2>
        {action}
        {viewAll && (
          <Button variant="ghost" size="sm" onClick={viewAll.onClick} className="-mr-2 shrink-0">
            {viewAll.label ?? 'View all'}
          </Button>
        )}
      </div>

      <div className="overflow-auto p-4 md:p-6">
        {isEmpty && loadError ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {onRetry ? 'This didn’t load.' : 'This didn’t load. Reload the page to try again.'}
            </p>
            {onRetry && (
              <Button variant="outline" size="sm" onClick={onRetry}>
                Retry
              </Button>
            )}
          </div>
        ) : isEmpty && empty ? (
          // Quiet on purpose: a widget with nothing in it shouldn't shout (butler, 2026-12-19).
          <div className="flex items-start gap-2 text-sm text-muted-foreground">
            <span className="flex h-5 shrink-0 items-center" aria-hidden>
              <empty.icon className="h-4 w-4" />
            </span>
            <div>
              <p>{empty.title}</p>
              {empty.description && <p className="mt-1 text-caption">{empty.description}</p>}
            </div>
          </div>
        ) : children}
      </div>
    </div>
  );
}
