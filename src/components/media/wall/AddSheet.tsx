// "Add to <category>" (Figma 35:2 / 42:2), on useAddSearch / useAddEntry.
//
//   · Scoped to the category he's standing in (one tap widens to every kind).
//   · A title already in his list says "In your list" and opens it: never a duplicate.
//   · A collapsed show shows "N parts inside" (its seasons / specials / films).
//   · "Save as typed": the bare title, details fill in later. A novel / other
//     category (no source) only offers this.
//   · Link mode ("Can't update · tap to link"): the same box, prefilled with his
//     title; a pick LINKS that title (linkExisting) instead of adding a new one.
//     A work another of his titles holds says "Already on your “x”" and offers
//     Move it here (one batch, Undo puts both back).
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, PencilLine, Plus, RotateCcw, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { keepOpenOnToast } from './keep-open';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { CoverArt } from '@/components/media/CoverArt';
import { useAddEntry, useAddSearch } from '@/hooks/media/useAddFlow';
import { landingCategory, otherLandings, searchScopeOf, typeNames } from '@/lib/media-types';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { addScopeLine, enterAction, linkModeRows, matchedAlias, orderResults, preferOrigin, splitLibraryHits, workLabel, type AddCandidate, type ResultGroup } from '@/lib/media-add-search';
import { SOURCE_LABEL } from '@/lib/media-sources';
import { parseParts, partsCountLabel, showFacts } from '@/lib/show-parts';
import { useShowParts, type ShowItem } from '@/hooks/media/useShowParts';
import { useKnownParts } from '@/hooks/media/useKnownParts';
import type { MediaItem } from '@/components/media/types';
import { posterLabel } from './wall-view';

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const GROUP_LABEL: Record<ResultGroup['family'], string> = { comic: 'Comics', anime: 'Anime', screen: 'TV and films', novel: 'Novels' };
const COUNTRY: Record<string, string> = { JP: 'Japan', KR: 'Korea', CN: 'China', TW: 'Taiwan', HK: 'Hong Kong', US: 'USA', GB: 'UK' };

interface AddSheetProps {
  open: boolean;
  /** The category chip he's on ('all' when none). */
  category: string;
  /** Link mode: link this title of his instead of adding. */
  linkItem: MediaItem | null;
  library: MediaItem[];
  onClose: () => void;
  onOpenTitle: (id: number) => void;
  /** A new title was added (not linked, not already there): the page asks "Where are you?". */
  onAdded?: (id: number) => void;
  /** What to start the box with ("Add “x”" under a search that found nothing). */
  seed?: string;
}

export function AddSheet(props: AddSheetProps) {
  if (!props.open) return null;
  return <AddSheetBody {...props} />;
}

function AddSheetBody({ category, linkItem, library, onClose, onOpenTitle, onAdded, seed }: AddSheetProps) {
  const { toast } = useToast();
  const target = linkItem ? linkItem.type : category === 'all' ? null : category;
  const scoped = target ? searchScopeOf(target) : 'all';
  const searchable = scoped !== null;
  // From a category: every kind, its own kind first (novels too, last). Link mode stays on its title's kind.
  const box = useAddSearch(library, linkItem ? scoped ?? 'all' : 'all');
  const { addPicked, addBare, undo, linkTo, unlink, moveHere, undoMove } = useAddEntry();
  const [openParts, setOpenParts] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // Link mode on a linked show: the parts its title sheet already knows (the same cached query).
  const linkedParts = useShowParts(linkItem && linkItem.link_status === 'linked' ? (linkItem as ShowItem) : null);
  const sameShow = (c: AddCandidate) => !!linkItem && (
    (c.source === linkItem.source && c.source_id === linkItem.source_id)
    || (!!linkItem.structure_source && c.source === linkItem.structure_source && c.source_id === linkItem.structure_id));
  // "Save as typed" from All: the category is his choice, shown in the row (default: his last one).
  const [typedCat, setTypedCat] = useState<string | null>(null);
  // Searching novels only (from All): a typed title is a novel too.
  const typedCategory = target ?? typedCat ?? (box.scope === 'novel' ? 'Novel' : box.bare?.category) ?? null;
  const input = useRef<HTMLInputElement | null>(null);

  // Link mode starts with his title in the box; "Add “x”" with x.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const q = linkItem ? linkItem.title : seed; if (q) box.setQuery(q); input.current?.focus(); }, []);

  const widen = () => box.setScope('all');
  const narrowed = box.scope !== 'all';
  // His own titles: on a category, those of its kind on top; his other kinds below the results ("Also in your list").
  const libHits = useMemo(() => splitLibraryHits(linkItem ? [] : box.library.slice(0, 4), target), [box.library, linkItem, target]);
  const hits = libHits.top;
  const inListType = (id: number) => library.find((r) => r.id === id)?.type ?? null;

  /** A picked result lands in the category he's on when it fits it (media-types landingCategory); the row says where. */
  const landIn = (c: AddCandidate): string | undefined => landingCategory(target, c);

  /** Link one of his titles; when it lands, say so with Undo (or point at the poster's Retry). */
  const linkAndTell = (id: number, title: string, c: AddCandidate) => {
    const pending = toast({ title: 'Linking…', description: `${title} → ${c.title}` });
    void linkTo(id, title, c).then(({ linked }) => {
      pending.dismiss(); // the job settled: its outcome replaces "Linking…"
      if (linked) {
        toast({
          title: 'Linked', description: `${title} updates from now on.`,
          action: <ToastAction altText="Undo" onClick={() => { void unlink(id).then((ok) => { if (!ok) toast({ title: 'Couldn’t undo', description: 'It changed since.', variant: 'destructive' }); }); }}>Undo</ToastAction>,
        });
      } else {
        toast({ title: 'Couldn’t link', description: `${title}: it shows on its poster with Retry.`, variant: 'destructive' });
      }
    });
  };

  /** Link mode: another of his titles already holds this work (one work, one title). */
  const holderOf = (c: AddCandidate): MediaItem | null => (!linkItem ? null
    : library.find((r) => r.id !== linkItem.id && r.link_status === 'linked' && r.source === c.source && r.source_id === c.source_id) ?? null);

  /** "Move it here": the holder lets go, this title takes it; Undo puts both back. */
  const moveAndTell = (holder: MediaItem, c: AddCandidate) => {
    if (!linkItem) return;
    const me = linkItem;
    void moveHere(me.id, holder.id, c).then((r) => {
      if (r.ok === true) {
        const batchId = r.batchId;
        toast({
          title: `Moved to ${me.title}`, description: `${holder.title} keeps its progress and cover.`,
          action: <ToastAction altText="Undo" onClick={() => { void undoMove(batchId).then((ok) => { if (!ok) toast({ title: 'Couldn’t undo all of it', description: 'One of them changed since.', variant: 'destructive' }); }); }}>Undo</ToastAction>,
        });
      } else if (r.reason === 'not-held') {
        linkAndTell(me.id, me.title, c); // it was let go meanwhile: an ordinary pick
      } else {
        toast({ title: 'Couldn’t move it', description: r.reason === 'changed' ? 'One of them changed meanwhile. Nothing was changed.' : 'Nothing was changed. Try again.', variant: 'destructive' });
      }
    });
  };

  /** `into`: one of his categories he chose on the row instead of where it lands ("Add to Donghua instead"). */
  const pick = async (c: AddCandidate, into?: string) => {
    if (c.inLibraryId != null) { onOpenTitle(c.inLibraryId); return; }
    const holder = holderOf(c);
    if (holder) { moveAndTell(holder, c); onClose(); return; }
    const key = `${c.source}:${c.source_id}`;
    setSaving(key);
    try {
      // A same-named title of his that isn't linked: link THAT one, never add a duplicate.
      const mine = !linkItem && c.linkToId != null ? library.find((r) => r.id === c.linkToId) : null;
      if (mine) {
        linkAndTell(mine.id, mine.title, c);
        onClose();
        return;
      }
      if (linkItem) {
        linkAndTell(linkItem.id, linkItem.title, c);
        onClose();
        return;
      }
      const type = into ?? landIn(c);
      const r = await addPicked(c, { type });
      if (r.kind === 'exists') { onOpenTitle(r.id); return; }
      toast({
        title: `Added to ${type ?? 'your list'}`,
        description: r.title,
        action: <ToastAction altText="Undo" onClick={() => { void undo(r.id); }}>Undo</ToastAction>,
      });
      box.clear();
      onClose();
      onAdded?.(r.id);
    } catch (e) {
      toast({ title: 'Couldn’t add', description: e instanceof Error ? e.message : 'Error', variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  const saveTyped = async () => {
    const title = box.bare?.title ?? box.query.trim();
    if (!title) return;
    setSaving('bare');
    try {
      const r = await addBare(title, typedCategory ?? undefined);
      if (r.kind === 'exists') { onOpenTitle(r.id); return; }
      toast({ title: `Added to ${typedCategory ?? 'your list'}`, description: r.title, action: <ToastAction altText="Undo" onClick={() => { void undo(r.id); }}>Undo</ToastAction> });
      box.clear();
      onClose();
      onAdded?.(r.id);
    } catch (e) {
      toast({ title: 'Couldn’t add', description: e instanceof Error ? e.message : 'Error', variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  const failed = box.lanes.filter((l) => l.status === 'busy' || l.status === 'down' || l.status === 'timeout');
  const searching = box.phase === 'searching';
  // His exact title first (the edge marks it), across kinds; then close matches (the edge's relaxed
  // search: a typo, a half-remembered title) under their own heading; then the rest.
  // Under a category made for a country (KDrama, his Donghua…), works made there first.
  const ownKind = target ? searchScopeOf(target) : null;
  const results = useMemo(() => preferOrigin(orderResults(box.groups, ownKind && ownKind !== 'all' ? ownKind : null), target), [box.groups, target, ownKind]);
  // Link mode is about ONE title: only source results, each with Link; a single exact match of its kind first.
  const linkView = useMemo(() => (linkItem ? linkModeRows(results, linkItem.type) : null), [results, linkItem]);
  const shownGroups = linkView ? linkView.groups : results;
  // Part counts already stored for these shows (a finished walk): the row says that number, never a stale "5+".
  const knownParts = useKnownParts(useMemo(() => results.flatMap((g) => g.results), [results]));
  /** One result row (the list and the link mode's Best match share it). */
  const renderRow = (c: AddCandidate, prevClose: boolean) => {
    const key = `${c.source}:${c.source_id}`;
    const partsOpen = openParts === key;
    const firstClose = !!c.close && !prevClose;
    return (
      <div key={key} className="flex flex-col gap-2">
        {firstClose && <p className="mt-1 text-xs font-medium text-muted-foreground">Close matches for what you typed</p>}
        {!c.close && !c.exact && prevClose && <p className="mt-1 text-xs font-medium text-muted-foreground">Other results</p>}
        <div className={cn('flex items-center gap-3 rounded-xl p-2', c.inLibraryId != null && 'border border-primary/40 bg-primary/10')}>
          <div className="relative h-16 w-11 shrink-0 overflow-hidden rounded-md bg-card">
            <CoverArt src={c.cover} title={c.title} initials={1} letterClassName="text-lg" lazy />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold text-foreground">{c.title}</p>
            {/* Found under another name (a novel's English title, a show's original one): say which, so he knows it. */}
            {(() => { const alias = matchedAlias(c, box.query); return alias ? <p className="truncate text-xs text-muted-foreground">Also “{alias}”</p> : null; })()}
            <p className="truncate text-xs text-muted-foreground">
              {/* Link mode: year and country on every row (same-named works are told apart only by them). */}
              {(linkItem
                ? [c.year ?? 'Year unknown', c.country ? COUNTRY[c.country] ?? c.country : 'Country unknown', c.format]
                // What the source says it is (kind · country · year), never the category he's standing in.
                : [workLabel(c), c.country ? COUNTRY[c.country] ?? c.country : null, c.year]).filter(Boolean).join(' · ')}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {/* What he's getting: a show's seasons / episodes / films from its parts; else what the source counts. */}
              {showFacts(parseParts(c.parts), c.partsTotal) ?? (c.chapters ? plural(c.chapters, 'chapter') : c.latest_chapter ? `Latest ch ${c.latest_chapter}` : c.episodes ? plural(c.episodes, 'episode') : '')}
            </p>
            <p className="truncate text-xs text-faint">{SOURCE_LABEL[c.source]}{c.alsoOn?.length ? ` · also on ${c.alsoOn.map((x) => SOURCE_LABEL[x]).join(', ')}` : ''}</p>
            {c.inLibraryId != null && <p className="text-xs font-semibold text-accent-2">In your list{inListType(c.inLibraryId) ? ` · ${inListType(c.inLibraryId)}` : ''}</p>}
            {c.inLibraryId == null && c.linkToId != null && !linkItem && <p className="text-xs font-semibold text-warning">You have this, not linked yet</p>}
            {holderOf(c) && <p className="truncate text-xs font-semibold text-warning">Already on your “{holderOf(c)!.title}”</p>}
            {(() => {
              if (linkItem || c.inLibraryId != null || c.linkToId != null) return null;
              const lands = landIn(c);
              const elsewhere = !!target && !!lands && lands.toLowerCase() !== target.toLowerCase();
              const others = otherLandings(c, lands);
              return (<>
                {/* On a category, a row of another kind says where it goes (a novel under Donghua → Novel). */}
                {elsewhere && <p className="truncate text-xs text-muted-foreground">Goes to {lands}</p>}
                {/* His own category made where this was (Donghua for a Chinese anime): one tap, never chosen for him. */}
                {others.map((o) => (
                  <button key={o} type="button" disabled={saving != null} onClick={() => void pick(c, o)}
                    className="mt-0.5 flex min-h-[32px] items-center self-start rounded-md text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 touch:min-h-[44px]">
                    Add to {o} instead
                  </button>
                ))}
              </>);
            })()}
            {(c.parts?.length ?? 0) >= 2 && (
              <button type="button" onClick={() => setOpenParts(partsOpen ? null : key)} aria-expanded={partsOpen}
                className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-primary">
                {/* Never a number the sheet then contradicts: "5+" while the search may not have seen them all,
                    the sheet's own count for the show this title is already linked to. */}
                {partsCountLabel(c.parts!.length, c.partsTotal, { count: Math.max(sameShow(c) ? linkedParts.data?.parts.length ?? 0 : 0, knownParts.get(`${c.source}:${c.source_id}`) ?? 0) })} parts inside {partsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>
          <Button type="button" className={cn('h-11 shrink-0', c.inLibraryId == null && 'border border-primary/55 bg-primary/25 text-primary hover:bg-primary/35')}
            variant={c.inLibraryId != null ? 'outline' : 'default'} disabled={saving != null} onClick={() => void pick(c)}>
            {saving === key ? <Loader2 className="h-4 w-4 animate-spin" /> : c.inLibraryId != null ? 'Open' : holderOf(c) ? 'Move it here' : linkItem ? 'Link' : c.linkToId != null ? 'Link to yours' : <><Plus className="h-4 w-4" aria-hidden="true" /> Add</>}
          </Button>
        </div>
        {partsOpen && (
          <div className="flex gap-3 overflow-x-auto pb-1 pl-14 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {c.parts!.map((p, i) => (
              <div key={p.source_id} className="flex w-16 shrink-0 flex-col gap-1">
                <div className="relative aspect-[2/3] overflow-hidden rounded-md bg-card">
                  <CoverArt src={p.cover} title={p.title} initials={1} letterClassName="text-base" lazy />
                </div>
                <span className="text-xs font-bold text-foreground">{/movie/i.test(p.format ?? '') ? 'Film' : /special|ova/i.test(p.format ?? '') ? 'Special' : `S${i + 1}`}</span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{p.title}</span>
                {p.episodes != null && <span className="text-xs text-faint">{plural(p.episodes, 'ep')}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };
  // On a category its own kind leads (and lands there); a row of another kind says where it goes.
  const heading = linkItem ? `Linking: ${linkItem.title} · ${linkItem.type}` : target ? `Add to ${target}` : 'Add a title';

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      {/* The Title box gets focus, not the first button in the sheet (the scope switch). */}
      <DialogContent {...keepOpenOnToast} onOpenAutoFocus={(e) => { e.preventDefault(); input.current?.focus(); }}>
        <DialogTitle className="pr-12 text-xl font-bold text-foreground">{heading}</DialogTitle>
        {linkItem ? (
          <DialogDescription className="sr-only">Pick the work this title is, so it updates by itself.</DialogDescription>
        ) : (() => {
          // Where a pick lands and what's searched, in words, with the one switch.
          const line = addScopeLine(target, box.scope, target ? searchScopeOf(target) : null);
          return (
            <DialogDescription asChild>
              <div className="-mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">{line.adds}</span>
                <span aria-hidden="true">·</span>
                <span>{line.searching}</span>
                {line.switchTo && (
                  <Button type="button" variant="link" className="h-10 px-1 text-sm" onClick={() => box.setScope(line.switchTo!)}>{line.switchLabel}</Button>
                )}
              </div>
            </DialogDescription>
          );
        })()}

        <form onSubmit={(e) => {
          e.preventDefault();
          // Enter does what the "Save as typed" row says, only when no row is listed (never auto-picks).
          const rowsListed = hits.length + libHits.also.length + results.reduce((n, g) => n + g.results.length, 0);
          if (enterAction({ query: box.query, rowsListed, linkMode: !!linkItem }) === 'save') void saveTyped();
        }}
          className="flex h-12 items-center gap-2 rounded-xl border border-primary/70 bg-card pl-3.5 pr-1.5 focus-within:ring-2 focus-within:ring-ring">
          <Search className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          {/* A bare input: the box around it is the field (no box inside a box). */}
          <input ref={input} type="text" value={box.query} onChange={(e) => box.setQuery(e.target.value)} placeholder="Title"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
            aria-label="Title" autoComplete="off" spellCheck={false} enterKeyHint="search"
            className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-none" />

        </form>

        <div className="flex max-h-[60dvh] flex-col gap-3 overflow-y-auto">
          {hits.map((h) => {
            const row = library.find((r) => r.id === h.id);
            return (
              <div key={h.id} className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3">
                <div className="relative h-16 w-11 shrink-0 overflow-hidden rounded-md">
                  <CoverArt src={row?.cover_image} title={h.title} initials={1} letterClassName="text-lg" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-foreground">{h.title}</p>
                  <p className="text-xs font-semibold text-accent-2">In your list · {h.type}{row ? ` · ${posterLabel(row).main}` : ''}</p>
                </div>
                <Button type="button" variant="outline" className="h-11" onClick={() => onOpenTitle(h.id)}>Open</Button>
              </div>
            );
          })}

          {searchable && box.query.trim().length >= 2 && (
            <>
              {searching && !results.length && (
                <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Searching…</p>
              )}
              {linkView?.best && (
                <section aria-label="Best match" className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-accent-2">Best match</h3>
                  {renderRow(linkView.best, false)}
                </section>
              )}
              {shownGroups.map((g) => (
                <section key={g.family} aria-label={GROUP_LABEL[g.family]} className="flex flex-col gap-2">
                  {(shownGroups.length > 1 || !narrowed) && <h3 className="text-xs font-semibold uppercase tracking-wide text-faint">{GROUP_LABEL[g.family]}</h3>}
                  {g.results.map((c, idx) => renderRow(c, !!g.results[idx - 1]?.close))}
                </section>
              ))}
              {box.phase === 'settled' && !results.length && (
                <p className="py-2 text-sm text-muted-foreground">No match{narrowed ? ' in this kind' : ''}.</p>
              )}
              {failed.length > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
                  <span>{[...new Set(failed.map((l) => SOURCE_LABEL[l.source]))].join(', ')} didn’t answer.</span>
                  {box.canRetry && <Button type="button" size="sm" variant="ghost" className="h-9 text-warning" onClick={box.retry}><RotateCcw className="h-3.5 w-3.5" /> Retry</Button>}
                </div>
              )}
              {narrowed && (
                <button type="button" onClick={widen} className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3 text-sm">
                  <span className="text-muted-foreground">Not here? Search every kind</span>
                  <span className="font-semibold text-primary">Show all</span>
                </button>
              )}
            </>
          )}

          {libHits.also.length > 0 && (
            <section aria-label="Also in your list" className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-faint">Also in your list</h3>
              {libHits.also.map((h) => (
                <div key={h.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-2">
                  <div className="min-w-0 flex-1 px-1">
                    <p className="truncate text-sm font-semibold text-foreground">{h.title}</p>
                    <p className="text-xs text-muted-foreground">In your list · {h.type}</p>
                  </div>
                  <Button type="button" variant="outline" className="h-11" onClick={() => onOpenTitle(h.id)}>Open</Button>
                </div>
              ))}
            </section>
          )}

          {!linkItem && box.query.trim() && (
            <div className="flex items-center gap-2 rounded-xl border border-dashed border-border-strong pr-2">
              <button type="button" onClick={() => void saveTyped()} disabled={saving != null}
                className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left disabled:opacity-60">
                <PencilLine className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-semibold text-foreground">Save “{box.query.trim()}” as typed</span>
                  <span className="text-xs text-muted-foreground">
                    {target
                      ? (searchable ? `Adds to ${target} · details fill in later` : `Adds to ${target} · no source to look it up; it’s yours to keep`)
                      : 'Details fill in later'}
                  </span>
                </span>
              </button>
              {/* On All, where it lands is one tap, never a silent reuse of his last category. */}
              {!target && (
                <Select value={typedCategory ?? undefined} onValueChange={setTypedCat}>
                  <SelectTrigger aria-label="Save into category" className="h-10 w-auto shrink-0 gap-1.5 rounded-full border-border bg-secondary px-3 text-xs">
                    <span className="text-muted-foreground">in</span> <SelectValue placeholder="Category" />
                  </SelectTrigger>
                  <SelectContent>
                    {typeNames().map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}


