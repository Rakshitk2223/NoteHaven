import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import {
  Gift, Plus, Trash2, Check, RotateCcw, ExternalLink, Pencil, Tag, Archive, ArchiveRestore,
} from 'lucide-react';
import { PageShell } from '@/components/PageShell';
import { StatTile } from '@/components/StatTile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/ui/empty-state';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import {
  ListToolbar, Pill, ListSkeleton, NoMatches, LoadError, SetupNeeded, ListRows, ListRow, RowMenu, type MenuAction,
} from '@/components/ListPage';
import { useRememberedState, oneOf } from '@/hooks/use-remembered-state';
import { useListQuery, optimistic } from '@/hooks/use-list-query';
import { useDeleteWithUndo } from '@/hooks/use-delete-with-undo';
import { cn } from '@/lib/utils';
import { formatCurrency, currencySymbol } from '@/lib/ledger';
import {
  listWishlistItems, createWishlistItem, updateWishlistItem, deleteWishlistItem, restoreWishlistItem,
  updatePrice, findFreshDeals, markDealsNotified, priceHistory, isDeal,
  isMissingTableError,
  type WishlistItem, type WishlistDraft, type WishlistStatus,
} from '@/lib/wishlist';
import { withScheme } from '@/lib/url';

const WISHLIST_KEY = ['wishlist', 'list'];

const money = (n: number) => formatCurrency(n).replace(/\.00$/, '');

const urlHost = (url: string): string | null => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
};

interface FormDraft {
  name: string;
  url: string;
  current_price: string; // raw input, parsed on save
  target_price: string;
  notes: string;
}

const emptyForm = (): FormDraft => ({ name: '', url: '', current_price: '', target_price: '', notes: '' });

const itemToForm = (i: WishlistItem): FormDraft => ({
  name: i.name,
  url: i.url ?? '',
  current_price: i.current_price != null ? String(i.current_price) : '',
  target_price: i.target_price != null ? String(i.target_price) : '',
  notes: i.notes ?? '',
});

const parsePrice = (raw: string): number | null => {
  const n = Number(raw.replace(/[,\s]/g, ''));
  return raw.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : null;
};

const formToDraft = (f: FormDraft): WishlistDraft => ({
  name: f.name,
  url: withScheme(f.url),
  current_price: parsePrice(f.current_price),
  target_price: parsePrice(f.target_price),
  notes: f.notes,
});

type Filter = 'all' | 'active' | 'deals' | 'purchased' | 'archived';

const Wishlist = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const {
    data: items, setData: setItems, isPending: loading, isError, error, isSuccess, isFetching, refetch,
  } = useListQuery<WishlistItem>(WISHLIST_KEY, listWishlistItems);
  const missingTable = isError && isMissingTableError(error);

  const [search, setSearch] = useState('');
  // Remembered per page (localStorage listView:wishlist:filter).
  const [filter, setFilter] = useRememberedState<Filter>('listView:wishlist:filter', 'all', oneOf<Filter>('all', 'active', 'deals', 'purchased', 'archived'));

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<WishlistItem | null>(null);
  const [form, setForm] = useState<FormDraft>(emptyForm());
  const [saving, setSaving] = useState(false);

  const [priceFor, setPriceFor] = useState<WishlistItem | null>(null);
  const [priceInput, setPriceInput] = useState('');
  const [priceSaving, setPriceSaving] = useState(false);


  // In-app deal notice: one toast per batch of fresh deals after the first fetch
  // settles, then stamp them so revisits stay quiet until a price rises again.
  const dealsChecked = useRef(false);
  useEffect(() => {
    if (dealsChecked.current || !isSuccess || isFetching) return;
    dealsChecked.current = true;
    const fresh = findFreshDeals(items);
    if (fresh.length === 0) return;
    toast({
      title: 'Price drop',
      description: `${fresh.length} ${fresh.length === 1 ? 'item is' : 'items are'} at or below your target price.`,
    });
    const now = new Date().toISOString();
    const ids = new Set(fresh.map((i) => i.id));
    setItems((rows) => rows.map((i) => (ids.has(i.id) ? { ...i, price_drop_notified_at: now } : i)));
    markDealsNotified([...ids]).catch(() => { /* best-effort; re-toasts next visit */ });
  }, [isSuccess, isFetching, items, setItems, toast]);

  const counts = useMemo(() => ({
    all: items.length,
    active: items.filter((i) => i.status === 'active').length,
    deals: items.filter(isDeal).length,
    purchased: items.filter((i) => i.status === 'purchased').length,
    archived: items.filter((i) => i.status === 'archived').length,
  }), [items]);

  const stats = useMemo(() => {
    const active = items.filter((i) => i.status === 'active');
    const totalCost = active.reduce((s, i) => s + (i.current_price ?? 0), 0);
    // What buying at target (instead of today's price) would save, over-target items only.
    const totalSavings = active.reduce((s, i) => {
      if (i.current_price == null || i.target_price == null) return s;
      return s + Math.max(0, i.current_price - i.target_price);
    }, 0);
    return { totalCost, totalSavings };
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (filter === 'deals' && !isDeal(i)) return false;
      if (filter !== 'all' && filter !== 'deals' && i.status !== filter) return false;
      if (q && !i.name.toLowerCase().includes(q) && !(i.notes ?? '').toLowerCase().includes(q)
        && !(i.url ?? '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, filter, search]);

  const clearFilters = () => { setSearch(''); setFilter('all'); };

  const openAdd = () => { setEditing(null); setForm(emptyForm()); setDialogOpen(true); };
  const openEdit = (item: WishlistItem) => { setEditing(item); setForm(itemToForm(item)); setDialogOpen(true); };
  const openPriceDialog = (item: WishlistItem) => {
    setPriceFor(item);
    setPriceInput(item.current_price != null ? String(item.current_price) : '');
  };

  const replaceItem = (updated: WishlistItem) =>
    setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));

  const failed = (what: string) =>
    toast({ title: `Couldn't ${what}`, description: 'Check your connection and try again.', variant: 'destructive' });

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!form.name.trim() || saving) return;
    setSaving(true);
    try {
      const draft = formToDraft(form);
      if (editing) {
        // A new price typed in Edit is a price check too: it goes through
        // updatePrice so it lands in the history.
        const priceChanged = draft.current_price != null && draft.current_price !== editing.current_price;
        let updated = await updateWishlistItem(editing.id, priceChanged ? { ...draft, current_price: undefined } : draft);
        if (priceChanged) updated = await updatePrice(editing.id, draft.current_price!);
        replaceItem(updated);
      } else {
        const created = await createWishlistItem(draft);
        setItems((prev) => [created, ...prev]);
      }
      setDialogOpen(false);
    } catch (err) {
      console.error('Wishlist save failed:', err);
      failed('save');
    } finally {
      setSaving(false);
    }
  };

  const savePrice = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!priceFor || priceSaving) return;
    const newPrice = parsePrice(priceInput);
    if (newPrice == null) return;
    setPriceSaving(true);
    try {
      const updated = await updatePrice(priceFor.id, newPrice);
      replaceItem(updated);
      if (isDeal(updated) && updated.price_drop_notified_at == null) {
        toast({ title: 'Price drop', description: `${updated.name} is at or below your target.` });
        markDealsNotified([updated.id]).catch(() => { /* best-effort */ });
      }
      setPriceFor(null);
    } catch {
      failed('log the price');
    } finally {
      setPriceSaving(false);
    }
  };

  const STATUS_DONE: Record<WishlistStatus, string> = { active: 'Back on your list', purchased: 'Marked bought', archived: 'Archived' };
  // Under a filter the row leaves the list, so the result gets a toast with Undo (UI-RULES §9).
  const setStatus = async (item: WishlistItem, next: WishlistStatus, undoable = true) => {
    const prev = item.status as WishlistStatus;
    try {
      await optimistic<WishlistItem>(qc, WISHLIST_KEY,
        (rows) => rows.map((i) => (i.id === item.id ? { ...i, status: next } : i)),
        () => updateWishlistItem(item.id, { status: next }));
    } catch {
      failed('update the item');
      return;
    }
    if (!undoable) return;
    toast({
      title: STATUS_DONE[next],
      description: item.name,
      action: <ToastAction altText="Undo" onClick={() => void setStatus({ ...item, status: next }, prev, false)}>Undo</ToastAction>,
    });
  };

  const deleteItem = useDeleteWithUndo<WishlistItem>(WISHLIST_KEY, { remove: (i) => deleteWishlistItem(i.id), restore: restoreWishlistItem, deleted: 'Item deleted' });

  const listEmpty = !loading && !isError && items.length === 0;
  const sym = currencySymbol();

  const menuFor = (item: WishlistItem): MenuAction[] => {
    const actions: MenuAction[] = [{ label: 'Edit', icon: Pencil, onSelect: () => openEdit(item) }];
    actions.push(item.status === 'purchased'
      ? { label: 'Mark not bought', icon: RotateCcw, onSelect: () => setStatus(item, 'active') }
      : { label: 'Mark bought', icon: Check, onSelect: () => setStatus(item, 'purchased') });
    actions.push(item.status === 'archived'
      ? { label: 'Unarchive', icon: ArchiveRestore, onSelect: () => setStatus(item, 'active') }
      : { label: 'Archive', icon: Archive, onSelect: () => setStatus(item, 'archived') });
    actions.push({ label: 'Delete', icon: Trash2, onSelect: () => void deleteItem(item), destructive: true });
    return actions;
  };

  const filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'active', label: 'To buy' },
    { key: 'deals', label: 'Deals' },
    { key: 'purchased', label: 'Bought' },
    { key: 'archived', label: 'Archived' },
  ];

  return (
    <PageShell
      title="Wishlist"
      icon={Gift}
      maxWidth="5xl"
      hideSearch
      // An empty wishlist's empty state carries the one Add.
      actions={listEmpty || missingTable || isError ? undefined : <Button onClick={openAdd}><Plus className="h-4 w-4" aria-hidden />Add item</Button>}
      mobileActions={listEmpty || missingTable || isError ? undefined : (
        <Button size="icon" onClick={openAdd} aria-label="Add item"><Plus className="h-5 w-5" aria-hidden /></Button>
      )}
    >
      <div className="space-y-6">
        {items.length > 0 && (
          <div className="grid grid-cols-2 gap-3">
            <StatTile label="To buy" value={money(stats.totalCost)} hint={`${counts.active} ${counts.active === 1 ? 'item' : 'items'} at today's prices`} />
            <StatTile
              label="Over target"
              value={money(stats.totalSavings)}
              hint={counts.deals > 0 ? `${counts.deals} at target now` : 'What waiting for your targets saves'}
            />
          </div>
        )}

        {items.length > 0 && (
          <ListToolbar
            search={search}
            onSearch={setSearch}
            searchLabel="Search your wishlist"
            pillsLabel="Filter items"
            pills={filters
              // Archived appears once something is archived (or while it's the filter).
              .filter((f) => f.key !== 'archived' || counts.archived > 0 || filter === 'archived')
              .map((f) => (
                <Pill key={f.key} active={filter === f.key} onClick={() => setFilter(f.key)} count={counts[f.key]}>{f.label}</Pill>
              ))}
          />
        )}

        {loading ? (
          <ListSkeleton variant="rows" />
        ) : missingTable ? (
          <SetupNeeded what="Wishlist" migration="22_wishlist.sql" onRetry={() => void refetch()} />
        ) : isError ? (
          <LoadError what="your wishlist" onRetry={() => void refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Gift}
            title="Nothing on your wishlist"
            description="Add what you want with a target price, then log prices as you check them."
            action={<Button onClick={openAdd}><Plus className="h-4 w-4" aria-hidden />Add item</Button>}
          />
        ) : filtered.length === 0 ? (
          <NoMatches noun="items" onClear={clearFilters} />
        ) : (
          <ListRows label="Wishlist items">
            {filtered.map((item) => {
              const deal = isDeal(item);
              const href = withScheme(item.url);
              const host = href ? urlHost(href) : null;
              const checks = priceHistory(item).length;
              const delta = item.current_price != null && item.target_price != null ? item.current_price - item.target_price : null;
              const meta = [
                host,
                item.target_price != null ? `target ${money(item.target_price)}` : null,
                checks > 0 ? `${checks} price ${checks === 1 ? 'check' : 'checks'}` : null,
              ].filter(Boolean).join(' · ');
              const note = item.status === 'purchased' ? 'Bought'
                : item.status === 'archived' ? 'Archived'
                : deal ? 'At target'
                : delta != null ? `${money(delta)} over` : null;
              return (
                <ListRow
                  key={item.id}
                  onOpen={() => openEdit(item)}
                  title={item.name}
                  meta={meta || undefined}
                  muted={item.status !== 'active'}
                  aside={(
                    <>
                      <span className={cn('block text-sm font-semibold tabular-nums', deal ? 'text-success' : 'text-foreground')}>
                        {item.current_price != null ? money(item.current_price) : '—'}
                      </span>
                      {note && <span className={cn('mt-1 block text-caption', deal ? 'text-success' : 'text-muted-foreground')}>{note}</span>}
                    </>
                  )}
                  actions={(
                    <>
                      {/* The store, one tap away (it was inside ⋯). A blank keeps the columns lined up. */}
                      {href ? (
                        <Button asChild variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground hover:text-foreground">
                          <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open ${host ?? 'the store page'} for ${item.name} (new tab)`} title={host ?? undefined}>
                            <ExternalLink className="h-4 w-4" aria-hidden />
                          </a>
                        </Button>
                      ) : (
                        <span className="h-[40px] w-[40px] shrink-0 md:h-[32px] md:w-[32px] touch:min-h-[44px] touch:min-w-[44px]" aria-hidden />
                      )}
                      {/* The quick action, always labelled: a bare tag icon read as "tag this item". */}
                      {item.status === 'active' ? (
                        <Button variant="ghost" size="sm" className="w-[64px] shrink-0 px-2 md:w-[96px]" onClick={() => openPriceDialog(item)} aria-label={`Log a price for ${item.name}`}>
                          <Tag className="hidden h-4 w-4 md:block" aria-hidden />
                          <span className="md:hidden">Price</span>
                          <span className="hidden md:inline">Log price</span>
                        </Button>
                      ) : (
                        <span className="w-[64px] shrink-0 md:w-[96px]" aria-hidden />
                      )}
                      <RowMenu name={item.name} actions={menuFor(item)} />
                    </>
                  )}
                />
              );
            })}
          </ListRows>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={save} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editing ? 'Edit item' : 'Add item'}</DialogTitle>
              <DialogDescription>What you want, and the price you'd buy it at.</DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              <Label htmlFor="wl-name">Name</Label>
              <Input id="wl-name" autoFocus={!editing} placeholder="Sony WH-1000XM5" value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="wl-url">Store link <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="wl-url" inputMode="url" placeholder="https://…" value={form.url}
                onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))} />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="wl-price">Price now ({sym})</Label>
                <Input id="wl-price" inputMode="decimal" placeholder="24990" className="tabular-nums" value={form.current_price}
                  onChange={(e) => setForm((f) => ({ ...f, current_price: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="wl-target">Buy at ({sym})</Label>
                <Input id="wl-target" inputMode="decimal" placeholder="19999" className="tabular-nums" value={form.target_price}
                  onChange={(e) => setForm((f) => ({ ...f, target_price: e.target.value }))} />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="wl-notes">Notes <span className="text-muted-foreground">(optional)</span></Label>
              <Textarea id="wl-notes" rows={3} placeholder="Which variant, why you want it"
                value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || !form.name.trim()}>
                {saving ? 'Saving…' : editing ? 'Save' : 'Add item'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={priceFor !== null} onOpenChange={(o) => { if (!o) setPriceFor(null); }}>
        <DialogContent className="sm:max-w-sm">
          <form onSubmit={savePrice} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Log a price</DialogTitle>
              <DialogDescription>
                {priceFor?.name}
                {priceFor?.target_price != null && ` · target ${money(priceFor.target_price)}`}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="wl-new-price">Price today ({sym})</Label>
              {/* Selected on focus: on a phone the old price took five backspaces. */}
              <Input id="wl-new-price" autoFocus inputMode="decimal" placeholder="21499" className="tabular-nums" value={priceInput}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setPriceInput(e.target.value)} />
            </div>
            {priceFor && priceHistory(priceFor).length > 0 && (
              <div>
                <p className="text-label text-muted-foreground">Last checks</p>
                <ul className="mt-2 divide-y divide-border text-sm">
                  {priceHistory(priceFor).slice(-5).reverse().map((p) => (
                    <li key={p.at} className="flex justify-between gap-4 py-2">
                      <span className="text-muted-foreground">{format(new Date(p.at), 'd MMM yyyy')}</span>
                      <span className="tabular-nums text-foreground">{money(p.price)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setPriceFor(null)}>Cancel</Button>
              <Button type="submit" disabled={priceSaving || parsePrice(priceInput) == null}>
                {priceSaving ? 'Saving…' : 'Log price'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

    </PageShell>
  );
};

export default Wishlist;
