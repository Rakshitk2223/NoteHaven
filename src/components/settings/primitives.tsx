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
    <section className={cn('zen-card p-5 sm:p-6', className)}>
      <header className="flex items-start justify-between gap-3 mb-4">
        <div className="flex items-start gap-3 min-w-0">
          {Icon && (
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-brand-soft text-primary ring-1 ring-primary/15">
              <Icon className="h-[18px] w-[18px]" />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-base font-semibold leading-tight">{title}</h2>
            {description && <p className="text-sm text-muted-foreground mt-0.5">{description}</p>}
          </div>
        </div>
        {action && <div className="flex-shrink-0">{action}</div>}
      </header>
      <div className="space-y-1">{children}</div>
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
  return (
    <div
      className={cn(
        'py-3 border-b border-border/40 last:border-0',
        // On a phone the label sits above its control: side by side, fixed-width
        // selects squeezed the labels into one-word-per-line columns.
        stacked ? 'space-y-2.5' : 'flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4',
        className,
      )}
    >
      <div className="min-w-0">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-sm font-medium cursor-pointer">{label}</label>
        ) : (
          <p className="text-sm font-medium">{label}</p>
        )}
        {description && <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{description}</p>}
      </div>
      {children && <div className={cn(stacked ? '' : 'min-w-0 sm:flex-shrink-0')}>{children}</div>}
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
              'inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-sm px-3 md:h-8 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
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
