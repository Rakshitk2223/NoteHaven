import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { X } from 'lucide-react';

interface PantryPanelProps {
  chips: string[];
  onChange: (chips: string[]) => void;
  /** how many recipes currently match (shown when ≥1 chip) */
  matchCount?: number;
}

/**
 * "Cook with what I have" panel — type ingredients, Enter or comma adds a
 * removable chip. The parent filters/ranks recipes while ≥1 chip is set.
 */
export function PantryPanel({ chips, onChange, matchCount }: PantryPanelProps) {
  const [input, setInput] = useState('');

  const commit = (raw: string) => {
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0) return;
    const existing = new Set(chips.map((c) => c.toLowerCase()));
    const next = [...chips];
    for (const p of parts) {
      if (!existing.has(p.toLowerCase())) {
        existing.add(p.toLowerCase());
        next.push(p);
      }
    }
    onChange(next);
    setInput('');
  };

  return (
    <section aria-labelledby="pantry-title" className="space-y-3 rounded-md border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="pantry-title" className="text-sm font-semibold">What can I make?</h2>
        <p className="text-caption text-muted-foreground">Add what you have; recipes are ranked by how much of each you can cook.</p>
        {chips.length > 0 && (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => onChange([])}>
            Clear ingredients
          </Button>
        )}
      </div>

      <Input
        aria-label="Ingredients you have"
        placeholder="Chicken, garlic, rice (Enter to add)"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            commit(input);
          } else if (e.key === 'Backspace' && !input && chips.length > 0) {
            onChange(chips.slice(0, -1));
          }
        }}
        onBlur={() => { if (input.trim()) commit(input); }}
      />

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <span
              key={chip}
              className="inline-flex h-[32px] items-center gap-1 rounded-sm border border-border-strong bg-secondary pl-3 pr-1 text-sm"
            >
              {chip}
              <button
                type="button"
                aria-label={`Remove ${chip}`}
                onClick={() => onChange(chips.filter((c) => c !== chip))}
                className="relative grid h-6 w-6 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-background hover:text-foreground after:absolute after:-inset-[10px] after:content-['']"
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </span>
          ))}
          {typeof matchCount === 'number' && (
            <span className="text-caption text-muted-foreground">
              {matchCount} {matchCount === 1 ? 'recipe matches' : 'recipes match'}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
