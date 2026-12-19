import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { initials } from '@/lib/work';

/**
 * Token input for the "helped" field. Names are stored as a real array, so this
 * commits one token at a time (Enter, comma, or blur) rather than parsing a
 * comma-separated string on save. Past names autocomplete so the same colleague
 * doesn't end up recorded three different ways.
 */
export function PeopleInput({ value, onChange, suggestions }: {
  value: string[];
  onChange: (next: string[]) => void;
  suggestions: string[];
}) {
  const [draft, setDraft] = useState('');

  const add = (raw: string) => {
    const name = raw.trim();
    setDraft('');
    if (!name) return;
    if (value.some((v) => v.toLowerCase() === name.toLowerCase())) return;
    onChange([...value, name]);
  };

  const matches = useMemo(() => {
    const q = draft.trim().toLowerCase();
    if (!q) return [];
    return suggestions
      .filter((s) => s.toLowerCase().includes(q) && !value.some((v) => v.toLowerCase() === s.toLowerCase()))
      .slice(0, 5);
  }, [draft, suggestions, value]);

  return (
    <div className="relative">
      {/* Same fill, border and focus ring as ui/Input, so it doesn't read as a different control. */}
      <div className="flex min-h-[40px] flex-wrap items-center gap-2 rounded-sm border border-border bg-muted px-2 py-1 touch:min-h-[44px] focus-within:border-border-strong focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background">
        {value.map((person) => (
          <span
            key={person}
            className="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-secondary py-1 pl-1 pr-1 text-xs font-medium"
          >
            <span className="grid h-6 w-6 place-items-center rounded-sm bg-background text-xs font-semibold text-muted-foreground">
              {initials(person)}
            </span>
            {person}
            <button
              type="button"
              onClick={() => onChange(value.filter((v) => v !== person))}
              aria-label={`Remove ${person}`}
              className="relative grid h-6 w-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive after:absolute after:-inset-[10px] after:content-['']"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </span>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add(draft);
            } else if (e.key === 'Backspace' && !draft && value.length > 0) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={() => add(draft)}
          placeholder={value.length === 0 ? 'Add a name…' : ''}
          aria-label="Add a person you helped"
          className="min-w-[7rem] flex-1 bg-transparent text-[16px] text-foreground outline-none md:text-[14px] placeholder:text-muted-foreground"
        />
      </div>

      {matches.length > 0 && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-md border border-border bg-popover shadow-2">
          {matches.map((s) => (
            <button
              key={s}
              type="button"
              // mouseDown, not click — the input's onBlur would otherwise commit
              // the partial draft and unmount this list before click fires.
              onMouseDown={(e) => { e.preventDefault(); add(s); }}
              className="flex min-h-[40px] w-full items-center gap-2 px-3 text-left text-sm transition-colors hover:bg-secondary touch:min-h-[44px]"
            >
              <span className="grid h-6 w-6 place-items-center rounded-full bg-secondary text-xs font-semibold text-muted-foreground">
                {initials(s)}
              </span>
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
