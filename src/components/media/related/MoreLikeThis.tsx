// "More like this" in the title sheet (picked S, Figma "Media · B airing · F more like this"): up to
// 6 recommendations for the work this title is linked to, in a row that scrolls sideways, at the
// end of the sheet after History. Anything already in his library is left out. A tap opens Add
// with the title in the box. Covers are the source's own (not copied, nothing saved): on the office
// network they show the plain tile. No answer, or nothing left after the filter: no row at all.
import { useQueryClient } from '@tanstack/react-query';
import { CoverArt } from '@/components/media/CoverArt';
import { WALL_KEY, type WallRow } from '@/hooks/media/useWallLibrary';
import { dropOwned, RELATED_SOURCE_NAME, relatedMeta, type RelatedLibRow } from './related';
import { useRelated } from './useRelated';

export function MoreLikeThis({ item, onAdd }: { item: RelatedLibRow | null | undefined; onAdd: (title: string) => void }) {
  const qc = useQueryClient();
  const { target, answer, waiting } = useRelated(item);
  if (!target) return null;
  const library = qc.getQueryData<WallRow[]>(WALL_KEY) ?? [];
  const picks = answer ? dropOwned(answer.items, library) : [];
  if (!waiting && !picks.length) return null;

  return (
    <section aria-labelledby="sheet-related" className="flex flex-col gap-3 border-t border-border pt-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="sheet-related" className="text-base font-bold text-foreground">More like this</h3>
        <span className="text-caption text-muted-foreground">From {RELATED_SOURCE_NAME[target.source]}</span>
      </div>
      {waiting ? (
        <div className="flex gap-2.5 overflow-hidden" aria-busy="true" aria-label="Loading suggestions">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="loading-shimmer aspect-[2/3] w-[80px] shrink-0 rounded-md" />)}
        </div>
      ) : (
        <ul className="-mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pb-1">
          {picks.map((p) => (
            <li key={`${p.source}:${p.id}`} className="w-[80px] shrink-0 snap-start">
              <button type="button" onClick={() => onAdd(p.title)} aria-label={`Add ${p.title}, ${relatedMeta(p)}`}
                className="group flex w-full flex-col gap-1.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                <span className="relative block aspect-[2/3] w-full overflow-hidden rounded-md ring-1 ring-border transition-[filter] duration-fast group-hover:brightness-110 group-active:brightness-[0.85] group-active:duration-0">
                  <CoverArt src={p.cover} title={p.title} lazy quiet />
                </span>
                <span aria-hidden="true" className="line-clamp-2 min-h-[2lh] text-caption font-semibold leading-snug text-foreground">{p.title}</span>
                <span aria-hidden="true" className="truncate text-caption text-muted-foreground">{relatedMeta(p)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
