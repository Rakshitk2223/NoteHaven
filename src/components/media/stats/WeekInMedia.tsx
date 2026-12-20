import { useMemo, useState } from 'react';
import { ChevronRight, Flame } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Segmented } from '@/components/settings/primitives';
import { CoverArt } from '@/components/media/CoverArt';
import { useIsMobile } from '@/hooks/use-mobile';
import { parseYMD } from '@/lib/date-utils';
import { cn } from '@/lib/utils';
import { useMediaStatsRows } from './useMediaStats';
import { buildStats, deltaText, type MediaStats, type Period, type StatsRange } from './week-stats';

export interface WeekInMediaProps {
  /** Open a title's sheet (a Most read or Finished row). The stats close first. */
  onOpenTitle?: (mediaId: number) => void;
  className?: string;
}

const RANGES: { value: StatsRange; label: string }[] = [
  { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' },
];
const NOUN: Record<StatsRange, string> = { week: 'week', month: 'month', year: 'year' };
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const n = (v: number) => v.toLocaleString();
const shortDate = (ymd: string) => { const d = parseYMD(ymd); return `${d.getDate()} ${MONTHS3[d.getMonth()]}`; };

/**
 * "This week · 142 ch · 18 titles · 12 days ›": one 44 px line (top of Up next on the laptop,
 * top of the tray's See all on the phone). Tapping it opens the stats: a bottom sheet on the
 * phone, a 480 px panel from the right from 768 px up. Reads only (media_progress_log).
 */
export function WeekInMedia({ onOpenTitle, className }: WeekInMediaProps) {
  const q = useMediaStatsRows();
  const [open, setOpen] = useState(false);
  const week = useMemo(() => (q.data ? buildStats(q.data, 'week', new Date()) : null), [q.data]);

  if (q.isPending) return <div className={cn('loading-shimmer h-[44px] rounded-md', className)} aria-hidden />;
  if (!week) return null; // a summary: on a read error it stays out of the way

  const unit = week.chapters > 0 ? `${n(week.chapters)} ch` : week.episodes > 0 ? `${n(week.episodes)} ep` : null;
  const streak = week.streak.current;
  const unitSpoken = week.chapters > 0 ? `${n(week.chapters)} chapters` : `${n(week.episodes)} episodes`;
  const spoken = unit
    ? `This week: ${unitSpoken}, ${week.titles} ${week.titles === 1 ? 'title' : 'titles'}${streak > 0 ? `, ${streak}-day streak` : ''}. Open your stats.`
    : 'This week: nothing logged yet. Open your stats.';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={spoken}
        className={cn(
          'flex min-h-[44px] w-full items-center gap-1.5 rounded-md border border-border bg-secondary pl-3 pr-2 text-left text-sm transition-colors hover:bg-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        <span className="shrink-0 text-muted-foreground">This week</span>
        <span className="min-w-0 truncate tabular-nums text-foreground">
          {unit ? `· ${unit} · ${week.titles} ${week.titles === 1 ? 'title' : 'titles'}` : '· nothing logged yet'}
        </span>
        {streak > 0 && (
          <>
            <span className="shrink-0 text-foreground" aria-hidden>·</span>
            <Flame className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="shrink-0 font-semibold tabular-nums text-foreground">{streak} {streak === 1 ? 'day' : 'days'}</span>
          </>
        )}
        <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open && <StatsSheet open={open} onOpenChange={setOpen} rows={q.data} onOpenTitle={onOpenTitle} />}
    </>
  );
}

function StatsSheet({ open, onOpenChange, rows, onOpenTitle }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  rows: NonNullable<ReturnType<typeof useMediaStatsRows>['data']>;
  onOpenTitle?: (id: number) => void;
}) {
  const phone = useIsMobile();
  const [range, setRange] = useState<StatsRange>('week');
  const s = useMemo(() => buildStats(rows, range, new Date()), [rows, range]);
  const openTitle = (id: number) => { onOpenChange(false); onOpenTitle?.(id); };
  const prevName = s.period.prev?.name;
  const empty = s.chapters === 0 && s.episodes === 0 && s.finished.length === 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={phone ? 'bottom' : 'right'}
        className={cn('flex flex-col gap-6', phone ? 'max-h-[90dvh] rounded-t-2xl px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]' : 'w-full sm:max-w-[480px]')}
      >
        <div className="space-y-3">
          <div className="space-y-1 pr-10">
            <SheetTitle className="text-xl font-bold text-foreground">Your {NOUN[range]} in media</SheetTitle>
            <SheetDescription className="text-caption text-muted-foreground">{s.period.label}</SheetDescription>
          </div>
          <span id="stats-range" className="sr-only">Period</span>
          <Segmented<StatsRange> value={range} onChange={setRange} options={RANGES} className="flex w-full" aria-labelledby="stats-range" />
        </div>

        {empty ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Nothing logged this {NOUN[range]} yet. Every +1 shows up here.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Tile value={n(s.chapters)} label="chapters" hint={deltaText(s.chapters, s.prevChapters, prevName)} />
              <Tile value={n(s.episodes)} label="episodes" hint={deltaText(s.episodes, s.prevEpisodes, prevName)} />
              <Tile value={n(s.titles)} label={s.titles === 1 ? 'title moved on' : 'titles moved on'} />
              <Tile value={n(s.finished.length)} label="finished" />
            </div>

            <Bars title={range === 'year' ? 'Chapters a month' : 'Chapters a day'} unit="chapters" values={s.chaptersBy} period={s.period}
              note={s.chaptersPerDay ? `avg ${n(s.chaptersPerDay)} a day` : null} />
            {s.episodes > 0
              ? <Bars title={range === 'year' ? 'Episodes a month' : 'Episodes a day'} unit="episodes" values={s.episodesBy} period={s.period}
                  note={s.episodesPerDay ? `avg ${n(s.episodesPerDay)} a day` : null} />
              : <p className="-mt-3 text-sm text-muted-foreground">No episodes this {NOUN[range]}.</p>}

            <div className="grid grid-cols-2 gap-2">
              <Mini label="Streak" value={`${s.streak.current} ${s.streak.current === 1 ? 'day' : 'days'}`}
                sub={s.streak.longest > s.streak.current && s.streak.longestEnded ? `best ${s.streak.longest} · to ${shortDate(s.streak.longestEnded)}` : 'your best'} />
              <Mini label="Pace"
                value={s.chaptersPerDay || !s.episodesPerDay ? `${n(s.chaptersPerDay ?? 0)} ch a day` : `${n(s.episodesPerDay)} ep a day`}
                sub={s.prevChaptersPerDay !== null && prevName ? `${prevName} ${n(s.prevChaptersPerDay)}` : 'so far this year'} />
            </div>

            {s.mostRead.length > 0 && (
              <section aria-labelledby="stats-most-read" className="space-y-1">
                <h3 id="stats-most-read" className="text-sm font-semibold text-foreground">Most read</h3>
                <ol>
                  {s.mostRead.map((t, i) => (
                    <li key={t.title.id}>
                      <TitleRow rank={i + 1} title={t.title} meta={`${t.fromText} → ${t.toText}`}
                        right={[t.chapters ? `${n(t.chapters)} ch` : null, t.episodes ? `${n(t.episodes)} ep` : null].filter(Boolean).join(' · ')}
                        onOpen={onOpenTitle ? () => openTitle(t.title.id) : undefined} />
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {s.finished.length > 0 && (
              <section aria-labelledby="stats-finished" className="space-y-1">
                <h3 id="stats-finished" className="text-sm font-semibold text-foreground">Finished</h3>
                <ul>
                  {s.finished.map((f) => (
                    <li key={f.title.id}>
                      <TitleRow title={f.title}
                        meta={`Finished ${range === 'week' ? DAY_NAMES[parseYMD(f.day).getDay()] : shortDate(f.day)}`}
                        onOpen={onOpenTitle ? () => openTitle(f.title.id) : undefined} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Tile({ value, label, hint }: { value: string; label: string; hint?: string | null }) {
  return (
    <div className="rounded-lg bg-secondary px-3.5 py-3">
      <p className="text-2xl font-semibold tabular-nums text-foreground">{value}</p>
      <p className="text-caption text-muted-foreground">{label}</p>
      {hint && <p className="text-caption text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Mini({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border border-border px-3.5 py-3">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="text-base font-semibold tabular-nums text-foreground">{value}</p>
      <p className="text-caption text-muted-foreground">{sub}</p>
    </div>
  );
}

/**
 * Bars per day (per month for a year): one series, its own axis (chapters and episodes are never
 * on one chart). Thin cyan marks, rounded at the top, square at the baseline. Values show on the
 * top bar, today's, and whichever bar he hovers or taps. The whole chart reads as one sentence.
 */
function Bars({ title, unit, values, period, note }: { title: string; unit: string; values: number[]; period: Period; note: string | null }) {
  const [picked, setPicked] = useState<number | null>(null);
  const max = Math.max(...values, 1);
  const top = values.indexOf(Math.max(...values));
  const todayIdx = period.buckets.findIndex((b) => b.key === (period.range === 'year' ? period.today.slice(0, 7) : period.today));
  const dense = values.length > 12;
  // A month labels days 1, 8, 15, 22, 29 and today; one too close to today gives way to it.
  const showLabel = (i: number) => !dense || i === todayIdx || (i % 7 === 0 && (todayIdx < 0 || Math.abs(i - todayIdx) > 2));
  const spoken = `${title}: ${period.buckets.map((b, i) => `${b.long} ${values[i]}`).join(', ')}.`;
  return (
    <section aria-label={title} className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {note && <span className="text-caption text-muted-foreground">{note}</span>}
      </div>
      <div role="img" aria-label={spoken}>
        <div className={cn('flex h-28 items-end', dense ? 'gap-[2px]' : 'gap-2')} onPointerLeave={() => setPicked(null)}>
          {values.map((v, i) => {
            const labelled = (i === top && v > 0) || (i === todayIdx && v > 0) || i === picked;
            return (
              <div key={period.buckets[i].key} aria-hidden className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                onPointerEnter={(e) => { if (e.pointerType === 'mouse') setPicked(i); }}
                onClick={() => setPicked(picked === i ? null : i)}
                title={`${period.buckets[i].long}: ${v} ${unit}`}>
                {labelled && <span className="text-caption font-medium tabular-nums text-foreground">{v}</span>}
                <div
                  className={cn('w-full max-w-6', v > 0 ? 'rounded-t-[4px] bg-accent-2' : 'h-[2px] rounded-[1px] bg-border')}
                  style={v > 0 ? { height: `${Math.max(4, Math.round((v / max) * 80))}px` } : undefined}
                />
              </div>
            );
          })}
        </div>
        <div className="h-px bg-border" />
        <div className={cn('mt-1.5 flex', dense ? 'gap-[2px]' : 'gap-2')} aria-hidden>
          {period.buckets.map((b, i) => (
            <span key={b.key} className={cn('flex-1 text-center text-caption tabular-nums', i === todayIdx ? 'font-semibold text-foreground' : 'text-muted-foreground', dense && 'overflow-visible whitespace-nowrap')}>
              {showLabel(i) ? b.short : ''}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

function TitleRow({ rank, title, meta, right, onOpen }: {
  rank?: number;
  title: MediaStats['mostRead'][number]['title'];
  meta: string;
  right?: string;
  onOpen?: () => void;
}) {
  const body = (
    <>
      {rank !== undefined && <span className="w-4 shrink-0 text-caption font-medium tabular-nums text-muted-foreground">{rank}</span>}
      <span className="relative h-[42px] w-7 shrink-0 overflow-hidden rounded-[4px] bg-muted ring-1 ring-border">
        <CoverArt src={title.cover_image} title={title.title} initials={1} lazy letterClassName="text-xs" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{title.title}</span>
        <span className="block truncate text-caption tabular-nums text-muted-foreground">{meta}</span>
      </span>
      {right && <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{right}</span>}
    </>
  );
  const cls = 'flex min-h-[52px] w-full items-center gap-3 rounded-md px-1 py-1.5 text-left';
  return onOpen
    ? <button type="button" onClick={onOpen} className={cn(cls, 'transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>{body}</button>
    : <div className={cls}>{body}</div>;
}
