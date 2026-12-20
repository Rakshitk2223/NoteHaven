// The title sheet's airing line (picked S, Figma "Media · B airing"), under his place:
// "Next: E22 · Fri 18:30 · in 3 days". Renders nothing without a countdown.
import { Clock } from 'lucide-react';
import type { AiringItem } from './airing';
import { useAiringFor } from './useAiring';

export function AiringLine({ item }: { item: AiringItem | null | undefined }) {
  const air = useAiringFor(item);
  if (!air) return null;
  const rest = air.sheet.split(' · ').slice(1).join(' · ');
  return (
    <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Next: <span className="font-semibold text-foreground">{air.episode}</span>{rest && ` · ${rest}`}</span>
    </p>
  );
}
