import type { LucideIcon } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

interface StatTileProps {
  label: string;
  value: React.ReactNode;
  /** One caption line under the number. */
  hint?: React.ReactNode;
  icon?: LucideIcon;
  /** Colours the number only (income, overdue…); the tile itself stays plain. */
  tone?: 'default' | 'success' | 'warning' | 'destructive';
  loading?: boolean;
  className?: string;
}

const TONE: Record<NonNullable<StatTileProps['tone']>, string> = {
  default: 'text-foreground',
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
};

/**
 * One headline number (UI-RULES §2): a resting card with a muted label, the
 * figure, and a caption. The one stat tile for every page, instead of five
 * look-alikes built five ways.
 */
export function StatTile({ label, value, hint, icon: Icon, tone = 'default', loading, className }: StatTileProps) {
  return (
    <div className={cn('rounded-md border border-border bg-card p-4', className)}>
      <p className="flex items-center gap-2 text-label text-muted-foreground">
        {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden />}
        <span className="truncate">{label}</span>
      </p>
      {loading ? (
        <Skeleton className="mt-2 h-8 w-24" />
      ) : (
        <p className={cn('mt-2 truncate text-2xl font-bold tabular-nums tracking-tight', TONE[tone])}>{value}</p>
      )}
      {hint && <p className="mt-1 truncate text-caption text-muted-foreground">{hint}</p>}
    </div>
  );
}
