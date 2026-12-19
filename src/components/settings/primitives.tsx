// Shared building blocks for the Settings page. Every section is composed from
// <SettingsSection> (a titled card) wrapping a stack of <SettingRow>s
// (label + description on the left, control on the right).

import * as React from 'react';
import { cn } from '@/lib/utils';

interface SectionProps {
  title: string;
  description?: string;
  icon?: React.ElementType;
  /** Optional right-aligned header control (e.g. a Reset button). */
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function SettingsSection({ title, description, icon: Icon, action, children, className }: SectionProps) {
  return (
    <section className={cn('rounded-md border border-border bg-card p-4 md:p-6', className)}>
      <header className="mb-2 flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          {Icon && <Icon className="mt-1 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />}
          <div className="min-w-0">
            <h2 className="text-h2 text-foreground">{title}</h2>
            {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      <div>{children}</div>
    </section>
  );
}

interface RowProps {
  label: React.ReactNode;
  description?: React.ReactNode;
  htmlFor?: string;
  /** Stack the control below the label instead of inline-right (for wide controls). */
  stacked?: boolean;
  children?: React.ReactNode;
  className?: string;
}

export function SettingRow({ label, description, htmlFor, stacked, children, className }: RowProps) {
  // Every control is named: a single control by htmlFor, anything else (a
  // Segmented, a set of swatches) as a group labelled by this row's label.
  const labelId = React.useId();
  return (
    <div
      className={cn(
        'border-b border-border py-4 last:border-0',
        // On a phone the label sits above its control: side by side, fixed-width
        // selects squeezed the labels into one-word-per-line columns.
        stacked ? 'space-y-3' : 'flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4',
        className,
      )}
    >
      <div className="min-w-0">
        {htmlFor ? (
          <label id={labelId} htmlFor={htmlFor} className="cursor-pointer text-sm font-medium text-foreground">{label}</label>
        ) : (
          <p id={labelId} className="text-sm font-medium text-foreground">{label}</p>
        )}
        {description && <p className="mt-1 text-caption text-muted-foreground">{description}</p>}
      </div>
      {children && (
        <div
          role={htmlFor ? undefined : 'group'}
          aria-labelledby={htmlFor ? undefined : labelId}
          className={cn(stacked ? '' : 'min-w-0 sm:shrink-0')}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** A horizontal set of pill choices — used for mode, density, radius, etc. */
interface SegmentedProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: React.ReactNode; icon?: React.ElementType }[];
  className?: string;
  /** The visible label that names the group (a Label's id). */
  'aria-labelledby'?: string;
}

/** A choice of two to four (UI-RULES §7): one row of toggle buttons, the chosen one raised. */
export function Segmented<T extends string>({ value, onChange, options, className, 'aria-labelledby': labelledBy }: SegmentedProps<T>) {
  return (
    <div role="group" aria-labelledby={labelledBy} className={cn('inline-flex items-center gap-1 rounded-sm bg-secondary p-1', className)}>
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={active}
            className={cn(
              'inline-flex h-[40px] flex-1 items-center justify-center gap-2 rounded-sm px-3 md:h-[32px] touch:min-h-[44px] touch:min-w-[44px] text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'bg-background text-foreground ring-1 ring-border' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon className="h-4 w-4" aria-hidden />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
