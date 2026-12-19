import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import {
  Compass, Plus, Trash2, Check, Circle, ImageIcon, Pencil, Plane, Mountain, Target, Ticket, HeartPulse,
  Briefcase, Heart, PiggyBank, Star,
} from 'lucide-react';
import { PageShell } from '@/components/PageShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DatePicker } from '@/components/ui/DatePicker';
import { EmptyState } from '@/components/ui/empty-state';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { Segmented } from '@/components/settings/primitives';
import {
  ListToolbar, Pill, ListSkeleton, NoMatches, LoadError, PictureGrid, PictureCard, CornerToggle, RowMenu,
} from '@/components/ListPage';
import { useRememberedState, oneOf } from '@/hooks/use-remembered-state';
import { useListQuery, optimistic } from '@/hooks/use-list-query';
import { useDeleteWithUndo } from '@/hooks/use-delete-with-undo';
import { cn } from '@/lib/utils';
import { formatDateForDisplay, dateToYMD, parseYMD } from '@/lib/date-utils';
import {
  fetchBucketItems, createBucketItem, updateBucketItem, deleteBucketItem, restoreBucketItem,
  setBucketStatus, suggestImage, attachBucketImage,
  BUCKET_CATEGORIES, CATEGORY_ORDER, STATUS_META, STATUS_ORDER,
  type BucketItem, type BucketDraft, type BucketStatus,
} from '@/lib/bucket-list';

const BUCKET_KEY = ['bucket', 'list'];

/** The picture-less card shows its category's icon (emoji are content, not chrome). */
const CATEGORY_ICON: Record<string, LucideIcon> = {
  Travel: Plane, Adventure: Mountain, Skills: Target, Experiences: Ticket, Health: HeartPulse,
  Career: Briefcase, Relationships: Heart, Finance: PiggyBank, Other: Star,
};
const categoryIcon = (c: string) => CATEGORY_ICON[c] ?? Star;

const emptyDraft = (): BucketDraft => ({
  title: '', description: '', category: 'Adventure', status: 'dreaming', image_url: '', target_date: '',
});

const itemToDraft = (i: BucketItem): BucketDraft => ({
  title: i.title,
  description: i.description ?? '',
  category: i.category,
  status: i.status as BucketStatus,
  image_url: i.image_url ?? '',
  target_date: i.target_date ?? '',
});

const BucketList = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: items, setData: setItems, isPending: loading, isError, refetch } = useListQuery<BucketItem>(BUCKET_KEY, fetchBucketItems);

  const [search, setSearch] = useState('');
  // Remembered per page (localStorage listView:bucket:*).
  const [filterCat, setFilterCat] = useRememberedState<string>('listView:bucket:category', 'all', (v): v is string => typeof v === 'string');
  const [filterStatus, setFilterStatus] = useRememberedState<'all' | BucketStatus>('listView:bucket:status', 'all', oneOf<'all' | BucketStatus>('all', ...STATUS_ORDER));

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<BucketItem | null>(null);
  const [draft, setDraft] = useState<BucketDraft>(emptyDraft());
  const [saving, setSaving] = useState(false);
  const [fetchingImg, setFetchingImg] = useState(false);

  const total = items.length;
  const statusCount = (s: BucketStatus) => items.filter((i) => i.status === s).length;
  const lived = statusCount('achieved');

  const catCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const i of items) c[i.category] = (c[i.category] ?? 0) + 1;
    return c;
  }, [items]);
  const activeCats = CATEGORY_ORDER.filter((c) => catCounts[c]);
  // A remembered category with nothing left in it would hide behind a missing Select.
  useEffect(() => {
    if (!loading && filterCat !== 'all' && !activeCats.includes(filterCat)) setFilterCat('all');
  }, [loading, filterCat, activeCats, setFilterCat]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (filterCat !== 'all' && i.category !== filterCat) return false;
      if (filterStatus !== 'all' && i.status !== filterStatus) return false;
      if (q && !i.title.toLowerCase().includes(q) && !(i.description ?? '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, search, filterCat, filterStatus]);

  const clearFilters = () => { setSearch(''); setFilterCat('all'); setFilterStatus('all'); };

  const openAdd = () => { setEditing(null); setDraft(emptyDraft()); setDialogOpen(true); };
  const openEdit = (item: BucketItem) => { setEditing(item); setDraft(itemToDraft(item)); setDialogOpen(true); };

  const autoImage = async () => {
    const q = draft.title.trim();
    if (!q) { toast({ title: 'Add a title first', description: 'The photo is found from the title.' }); return; }
    setFetchingImg(true);
    try {
      const url = await suggestImage(q);
      if (url) setDraft((d) => ({ ...d, image_url: url }));
      else toast({ title: 'No photo found', description: 'Try a simpler title, or paste a URL.', variant: 'destructive' });
    } finally {
      setFetchingImg(false);
    }
  };

  const findPhotoLater = async (item: BucketItem) => {
    const url = await suggestImage(item.title);
    if (!url) return;
    try {
      const withPhoto = await attachBucketImage(item.id, url);
      if (withPhoto) setItems((prev) => prev.map((i) => (i.id === withPhoto.id ? withPhoto : i)));
    } catch (err) {
      console.error('Bucket list photo attach failed:', err);
    }
  };

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!draft.title.trim() || saving) return;
    setSaving(true);
    try {
      const saved = editing
        ? await updateBucketItem(editing.id, draft, editing)
        : await createBucketItem(draft);
      setItems((prev) => (editing ? prev.map((i) => (i.id === saved.id ? saved : i)) : [saved, ...prev]));
      setDialogOpen(false);
      // No photo chosen: look for one after the save, so Save never waits on Openverse
      // (a free public API that can hang). It only fills a blank and fails quietly.
      if (!saved.image_url) void findPhotoLater(saved);
    } catch (err) {
      console.error('Bucket list save failed:', err);
      toast({ title: "Couldn't save", description: 'Check your connection and try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  // Under a status filter the card leaves the grid, so the result gets a toast with Undo.
  const toggleLived = async (item: BucketItem, undoable = true) => {
    const next: BucketStatus = item.status === 'achieved' ? 'dreaming' : 'achieved';
    const achieved_at = next === 'achieved' ? (item.achieved_at ?? dateToYMD(new Date())) : null;
    try {
      await optimistic<BucketItem>(qc, BUCKET_KEY,
        (rows) => rows.map((i) => (i.id === item.id ? { ...i, status: next, achieved_at } : i)),
        () => setBucketStatus(item, next));
    } catch {
      toast({ title: "Couldn't update", description: 'Check your connection and try again.', variant: 'destructive' });
      return;
    }
    if (!undoable) return;
    toast({
      title: next === 'achieved' ? 'Marked lived' : 'Back to dreaming',
      description: item.title,
      action: <ToastAction altText="Undo" onClick={() => void toggleLived({ ...item, status: next, achieved_at }, false)}>Undo</ToastAction>,
    });
  };

  const deleteDream = useDeleteWithUndo<BucketItem>(BUCKET_KEY, { remove: (i) => deleteBucketItem(i.id), restore: restoreBucketItem, deleted: 'Dream deleted' });

  const listEmpty = !loading && !isError && total === 0;
  const DraftIcon = categoryIcon(draft.category);

  return (
    <PageShell
      title="Bucket List"
      icon={Compass}
      subtitle={total > 0 ? `${lived} of ${total} lived` : undefined}
      hideSearch
      // An empty list's empty state carries the one Add.
      actions={listEmpty || isError ? undefined : <Button onClick={openAdd}><Plus className="h-4 w-4" aria-hidden />Add dream</Button>}
      mobileActions={listEmpty || isError ? undefined : (
        <Button size="icon" onClick={openAdd} aria-label="Add dream"><Plus className="h-5 w-5" aria-hidden /></Button>
      )}
    >
      <div className="space-y-6">
        {total > 0 && (
          <ListToolbar
            search={search}
            onSearch={setSearch}
            searchLabel="Search dreams"
            pillsLabel="Filter by status"
            pills={(
              <>
                <Pill active={filterStatus === 'all'} onClick={() => setFilterStatus('all')} count={total}>All</Pill>
                {STATUS_ORDER.map((s) => (
                  <Pill key={s} active={filterStatus === s} onClick={() => setFilterStatus(s)} count={statusCount(s)}>
                    {STATUS_META[s].label}
                  </Pill>
                ))}
              </>
            )}
            trailing={activeCats.length > 1 ? (
              <Select value={filterCat} onValueChange={setFilterCat}>
                <SelectTrigger className="w-full sm:w-48" aria-label="Category"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {activeCats.map((c) => (
                    <SelectItem key={c} value={c}>{BUCKET_CATEGORIES[c].label} ({catCounts[c]})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : undefined}
          />
        )}

        {loading ? (
          <ListSkeleton variant="cards" count={8} />
        ) : isError ? (
          <LoadError what="your bucket list" onRetry={() => void refetch()} />
        ) : total === 0 ? (
          <EmptyState
            icon={Compass}
            title="No dreams yet"
            description="Places to see, things to learn, moments to have. Each one gets a photo."
            action={<Button onClick={openAdd}><Plus className="h-4 w-4" aria-hidden />Add dream</Button>}
          />
        ) : filtered.length === 0 ? (
          <NoMatches noun="dreams" onClear={clearFilters} />
        ) : (
          <PictureGrid>
            {filtered.map((item) => {
              const isLived = item.status === 'achieved';
              // A date only: the status is already the corner toggle and the filter pills.
              const when = isLived && item.achieved_at
                ? `Lived ${formatDateForDisplay(item.achieved_at)}`
                : !isLived && item.target_date ? `By ${formatDateForDisplay(item.target_date)}` : null;
              return (
                <PictureCard
                  key={item.id}
                  image={item.image_url}
                  fallbackIcon={categoryIcon(item.category)}
                  title={item.title}
                  onOpen={() => openEdit(item)}
                  corner={(
                    <CornerToggle
                      pressed={isLived}
                      onClick={() => toggleLived(item)}
                      label={isLived ? `Mark “${item.title}” not lived` : `Mark “${item.title}” lived`}
                    >
                      {/* Shape, not only colour: an empty ring until lived, then a check. */}
                      {isLived
                        ? <Check className="h-4 w-4 text-success" strokeWidth={3} aria-hidden />
                        : <Circle className="h-4 w-4 text-muted-foreground" aria-hidden />}
                    </CornerToggle>
                  )}
                  menu={(
                    <RowMenu
                      name={item.title}
                      actions={[
                        { label: 'Edit', icon: Pencil, onSelect: () => openEdit(item) },
                        { label: 'Delete', icon: Trash2, onSelect: () => void deleteDream(item), destructive: true },
                      ]}
                    />
                  )}
                >
                  <p className="truncate text-caption text-muted-foreground">
                    {when && <><span className={isLived ? 'text-success' : undefined}>{when}</span> · </>}
                    {BUCKET_CATEGORIES[item.category]?.label ?? item.category}
                  </p>
                </PictureCard>
              );
            })}
          </PictureGrid>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={save} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editing ? 'Edit dream' : 'Add dream'}</DialogTitle>
              <DialogDescription>Something to do, see or become.</DialogDescription>
            </DialogHeader>

            <div className="relative h-36 overflow-hidden rounded-md border border-border bg-secondary">
              {draft.image_url ? (
                <img src={draft.image_url} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="grid h-full w-full place-items-center text-muted-foreground">
                  <DraftIcon className="h-8 w-8" aria-hidden />
                </div>
              )}
              <Button type="button" size="sm" variant="outline" className="absolute bottom-2 right-2 bg-background/70 backdrop-blur" onClick={autoImage} disabled={fetchingImg}>
                <ImageIcon className="h-4 w-4" aria-hidden />
                {fetchingImg ? 'Finding…' : 'Find a photo'}
              </Button>
            </div>

            <div className="space-y-2">
              <Label htmlFor="bl-title">Title</Label>
              <Input id="bl-title" autoFocus={!editing} placeholder="Go skydiving" value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} />
            </div>

            <div className="space-y-2">
              <span id="bl-status" className="text-label">Status</span>
              <Segmented<BucketStatus>
                aria-labelledby="bl-status"
                value={draft.status}
                onChange={(v) => setDraft((d) => ({ ...d, status: v }))}
                options={STATUS_ORDER.map((s) => ({ value: s, label: STATUS_META[s].label }))}
                className="flex w-full"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="bl-category">Category</Label>
                <Select value={draft.category} onValueChange={(v) => setDraft((d) => ({ ...d, category: v }))}>
                  <SelectTrigger id="bl-category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CATEGORY_ORDER.map((c) => (
                      <SelectItem key={c} value={c}>{BUCKET_CATEGORIES[c].label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <span id="bl-target" className="text-label">Target date <span className="text-muted-foreground">(optional)</span></span>
                <div aria-labelledby="bl-target" role="group">
                  <DatePicker
                    date={draft.target_date ? parseYMD(draft.target_date) : undefined}
                    setDate={(d) => setDraft((x) => ({ ...x, target_date: d ? dateToYMD(d) : '' }))}
                    placeholder="No date"
                    className="w-full"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="bl-notes">Notes <span className="text-muted-foreground">(optional)</span></Label>
              <Textarea id="bl-notes" rows={3} placeholder="Why it matters, where, with whom"
                value={draft.description} onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="bl-image">Photo URL <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="bl-image" inputMode="url" placeholder="https://…" value={draft.image_url}
                onChange={(e) => setDraft((d) => ({ ...d, image_url: e.target.value }))} />
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || !draft.title.trim()}>
                {saving ? 'Saving…' : editing ? 'Save' : 'Add dream'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

    </PageShell>
  );
};

export default BucketList;
