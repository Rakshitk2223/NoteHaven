import { useState, useEffect, useMemo, useRef } from 'react';
import { format } from 'date-fns';
import { Plus, CreditCard, Trash2, Pencil, TrendingUp, Bell, CheckCircle, MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/DatePicker';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { useToast } from '@/components/ui/use-toast';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { quoted } from '@/components/confirm-copy';
import { PageShell } from '@/components/PageShell';
import { StatTile } from '@/components/StatTile';
import { Segmented } from '@/components/settings/primitives';
import {
  fetchSubscriptions,
  createSubscription,
  updateSubscription,
  deleteSubscription,
  calculateSubscriptionSummary,
  calculateNextRenewalDate,
  formatAmount,
  getStatusLabel,
  type Subscription,
  type SubscriptionCategory
} from '@/lib/subscriptions';
import { ensureSubscriptionCategoriesExist } from '@/lib/category-init';
import { TagBadge } from '@/components/TagBadge';
import { currencySymbol, formatCurrency, isInactiveSubStatus, pinCancelEndDate } from '@/lib/ledger';
import { dateToYMD, parseYMD } from '@/lib/date-utils';

type FormStatus = 'active' | 'renew' | 'cancel';

/** "19 Dec", or "19 Dec 2027" outside this year. */
const shortDate = (ymd: string) => {
  const d = parseYMD(ymd);
  return format(d, d.getFullYear() === new Date().getFullYear() ? 'd MMM' : 'd MMM yyyy');
};

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  active: 'success',
  renew: 'neutral',
  cancel: 'warning',
  cancelled: 'danger',
};

const emptyForm = () => ({
  name: '',
  amount: '',
  billing_cycle: 'monthly' as 'monthly' | 'yearly',
  category_id: '',
  // dateToYMD: toISOString() is UTC, so before 05:30 IST it defaulted to yesterday.
  start_date: dateToYMD(new Date()),
  end_date: '',
  status: 'active' as FormStatus,
  notes: ''
});

const Subscriptions = () => {
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [categories, setCategories] = useState<SubscriptionCategory[]>([]);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [editingSubscription, setEditingSubscription] = useState<Subscription | null>(null);
  // Deleting a subscription also removes its derived charges from the ledger, so it
  // keeps a confirm step.
  const [pendingDelete, setPendingDelete] = useState<Subscription | null>(null);
  const [formData, setFormData] = useState(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      setLoadFailed(false);
      const [subsData, catsData] = await Promise.all([
        fetchSubscriptions(),
        ensureSubscriptionCategoriesExist()
      ]);
      setSubscriptions(subsData);
      setCategories(catsData);
    } catch (error) {
      console.error('Error loading subscriptions:', error);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  // Null-safe: a missing or malformed renewal date must not throw during render.
  const getDaysUntilRenewal = (date: string | null | undefined): number | null => {
    if (!date) return null;
    const renewal = parseYMD(date);
    if (isNaN(renewal.getTime())) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.ceil((renewal.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  };

  // A subscription whose end_date has passed has ENDED: it reads "Ended", not
  // "Overdue", and drops out of the costs, Active count and Renews soon (F-L03 / UX-33).
  // An end date of today still counts as running today.
  const todayYMD = dateToYMD(new Date());
  const isEnded = (sub: Subscription) => !!sub.end_date && sub.end_date < todayYMD;

  const summary = useMemo(() => {
    return calculateSubscriptionSummary(subscriptions.filter((s) => !isEnded(s)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscriptions, todayYMD]);

  // next_renewal_date is only computed when a subscription is saved; nothing rolls it
  // forward, so a cycle later every sub read "Overdue" (F-L03). Derive the effective
  // next renewal ON READ; never written back.
  const displaySubscriptions = useMemo(() => {
    const effective = (sub: Subscription): string | null => {
      const stored = sub.next_renewal_date;
      if (!stored || stored >= todayYMD) return stored;
      if (sub.status !== 'active' && sub.status !== 'renew') return stored;
      if (sub.billing_cycle !== 'monthly' && sub.billing_cycle !== 'yearly') return stored;
      const rolled = calculateNextRenewalDate(stored, sub.billing_cycle);
      return sub.end_date && rolled > sub.end_date ? stored : rolled;
    };
    return subscriptions
      .map((sub) => ({
        ...sub,
        next_renewal_date: effective(sub) as Subscription['next_renewal_date'],
        ended: isEnded(sub),
        // Cancelled or paused: it won't renew, whatever next_renewal_date says.
        stopping: isInactiveSubStatus(sub.status),
      }))
      .sort((a, b) => {
        const ra = a.ended ? 2 : a.stopping ? 1 : 0;
        const rb = b.ended ? 2 : b.stopping ? 1 : 0;
        if (ra !== rb) return ra - rb;
        if (!a.next_renewal_date) return b.next_renewal_date ? 1 : 0;
        if (!b.next_renewal_date) return -1;
        return a.next_renewal_date.localeCompare(b.next_renewal_date);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscriptions, todayYMD]);

  const renewsSoonCount = useMemo(() => {
    return displaySubscriptions.filter((sub) => {
      if (sub.ended || sub.stopping) return false;
      const days = getDaysUntilRenewal(sub.next_renewal_date);
      return days !== null && days >= 0 && days <= 7;
    }).length;
  }, [displaySubscriptions]);

  // One save at a time: a double tap on Save created the subscription twice.
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (savingRef.current) return;
    if (!formData.name.trim()) return setFormError('Enter a name.');
    // "abc" parsed to NaN and "-9" made a negative recurring charge.
    const amount = parseFloat(formData.amount);
    if (!formData.amount.trim() || !Number.isFinite(amount) || amount <= 0) {
      return setFormError('Enter an amount above 0.');
    }
    if (!formData.category_id) return setFormError('Pick a category.');
    if (!formData.start_date && !formData.end_date) return setFormError('Add a start or an end date.');
    if (formData.start_date && formData.end_date && formData.end_date < formData.start_date) {
      return setFormError('The end date is before the start date.');
    }
    setFormError(null);

    const refDate = formData.start_date || formData.end_date;
    const subscriptionData = {
      name: formData.name.trim(),
      amount,
      billing_cycle: formData.billing_cycle,
      category_id: parseInt(formData.category_id),
      start_date: formData.start_date || null,
      // Cancelling or pausing pins the end date (today), so a later edit can't move
      // the charges in Money Ledger.
      end_date: pinCancelEndDate(
        { status: formData.status, end_date: formData.end_date || null, start_date: formData.start_date || null },
        editingSubscription,
        todayYMD,
      ),
      next_renewal_date: calculateNextRenewalDate(refDate, formData.billing_cycle),
      status: formData.status,
      notes: formData.notes || null,
      ledger_category_id: null
    };

    savingRef.current = true;
    setSaving(true);
    try {
      if (editingSubscription) {
        await updateSubscription(editingSubscription.id, subscriptionData);
        // Patch the row in place: no refetch, no flash.
        const category = categories.find((c) => c.id === subscriptionData.category_id) ?? null;
        setSubscriptions((list) => list.map((s) => (s.id === editingSubscription.id
          ? { ...s, ...subscriptionData, category, updated_at: new Date().toISOString() } as Subscription
          : s)));
        toast({ title: 'Subscription saved' });
      } else {
        // No ledger row is written: the ledger derives each charge from the subscription.
        const created = await createSubscription(subscriptionData);
        setSubscriptions((list) => [...list, created]);
        toast({ title: 'Subscription added', description: 'Its charges now show in Money Ledger.' });
      }
      closeDialog();
    } catch (error) {
      console.error('Error saving subscription:', error);
      // Keep what he typed; say what failed.
      setFormError('Couldn’t save. Check your connection and try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Gone from the list at once; put back if the delete fails.
  const handleDelete = async (sub: Subscription) => {
    const before = subscriptions;
    setSubscriptions((list) => list.filter((s) => s.id !== sub.id));
    try {
      await deleteSubscription(sub.id);
      toast({ title: 'Subscription deleted' });
    } catch (error) {
      console.error('Error deleting subscription:', error);
      setSubscriptions(before);
      toast({ title: 'Couldn’t delete it', description: 'It’s back in the list. Try again.', variant: 'destructive' });
    }
  };

  const openAdd = () => {
    setEditingSubscription(null);
    setFormData(emptyForm());
    setFormError(null);
    setIsAddDialogOpen(true);
  };

  const handleEdit = (subscription: Subscription) => {
    setEditingSubscription(subscription);
    setFormData({
      name: subscription.name,
      amount: subscription.amount.toString(),
      billing_cycle: subscription.billing_cycle,
      category_id: subscription.category_id?.toString() || '',
      start_date: subscription.start_date,
      end_date: subscription.end_date || '',
      status: (['active', 'renew', 'cancel'].includes(subscription.status) ? subscription.status : 'cancel') as FormStatus,
      notes: subscription.notes || ''
    });
    setFormError(null);
    setIsAddDialogOpen(true);
  };

  const closeDialog = () => {
    setIsAddDialogOpen(false);
    setEditingSubscription(null);
    setFormData(emptyForm());
    setFormError(null);
  };

  /** What the row says on the right: when it renews, or when it stops. */
  const whenLines = (sub: (typeof displaySubscriptions)[number]): [string, string | null] => {
    if (sub.ended) return [sub.end_date ? `Ended ${shortDate(sub.end_date)}` : 'Ended', null];
    if (sub.stopping) {
      // A cancelled or paused sub never "renews in 31 days" (nh-test, 2026-12-19).
      return sub.end_date ? [`Ends ${shortDate(sub.end_date)}`, null] : ['Won’t renew', null];
    }
    const days = getDaysUntilRenewal(sub.next_renewal_date);
    const main = days === null ? 'No renewal date'
      : days === 0 ? 'Renews today'
      : days === 1 ? 'Renews tomorrow'
      : days < 0 ? 'Overdue'
      : `Renews in ${days} days`;
    const date = sub.next_renewal_date ? shortDate(sub.next_renewal_date) : null;
    const ends = sub.end_date ? `ends ${shortDate(sub.end_date)}` : null;
    return [main, [date, ends].filter(Boolean).join(' · ') || null];
  };

  return (
    <PageShell
      title="Subscriptions"
      icon={CreditCard}
      subtitle="What you pay for, and when it renews"
      actions={
        <Button onClick={openAdd}>
          <Plus className="h-4 w-4" aria-hidden />
          Add subscription
        </Button>
      }
      mobileActions={
        <Button size="icon" className="h-11 w-11" onClick={openAdd} aria-label="Add subscription">
          <Plus className="h-4 w-4" aria-hidden />
        </Button>
      }
    >
      <Dialog open={isAddDialogOpen} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingSubscription ? 'Edit subscription' : 'Add subscription'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="sub-name">Name</Label>
              <Input
                id="sub-name"
                autoFocus
                placeholder="e.g. Netflix"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="sub-amount">Amount ({currencySymbol()})</Label>
                <Input
                  id="sub-amount"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  placeholder="0.00"
                  value={formData.amount}
                  onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label id="sub-cycle-label">Billed</Label>
                <Segmented
                  aria-labelledby="sub-cycle-label"
                  className="w-full"
                  value={formData.billing_cycle}
                  onChange={(v) => setFormData({ ...formData, billing_cycle: v })}
                  options={[{ value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' }]}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sub-category">Category</Label>
              <Select value={formData.category_id} onValueChange={(v) => setFormData({ ...formData, category_id: v })}>
                <SelectTrigger id="sub-category">
                  <SelectValue placeholder="Pick a category" />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={category.id.toString()}>
                      {category.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Start date (optional)</Label>
                <DatePicker
                  date={formData.start_date ? parseYMD(formData.start_date) : undefined}
                  setDate={(d) => setFormData({ ...formData, start_date: d ? dateToYMD(d) : '' })}
                  placeholder="No start date"
                />
              </div>
              <div className="space-y-2">
                <Label>End date (optional)</Label>
                <DatePicker
                  date={formData.end_date ? parseYMD(formData.end_date) : undefined}
                  setDate={(d) => setFormData({ ...formData, end_date: d ? dateToYMD(d) : '' })}
                  placeholder="No end date"
                />
              </div>
              <p className="text-caption text-muted-foreground sm:col-span-2">Add a start or an end date.</p>
            </div>

            <div className="space-y-2">
              <Label id="sub-status-label">Status</Label>
              <Segmented
                aria-labelledby="sub-status-label"
                className="w-full"
                value={formData.status}
                onChange={(v) => setFormData({ ...formData, status: v })}
                options={[
                  { value: 'active', label: 'Active' },
                  { value: 'renew', label: 'Renew' },
                  { value: 'cancel', label: 'Will cancel' },
                ]}
              />
              <p className="text-caption text-muted-foreground">
                “Will cancel” stops its charges from today.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sub-notes">Notes (optional)</Label>
              <Input
                id="sub-notes"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              />
            </div>

            {formError && <p className="text-sm text-destructive" role="alert">{formError}</p>}

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={closeDialog}>Cancel</Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving…' : editingSubscription ? 'Save' : 'Add subscription'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatTile label="Monthly cost" icon={CreditCard} value={formatCurrency(summary.monthlyTotal)} hint="Active and Renew" loading={loading} />
          <StatTile label="Yearly cost" icon={TrendingUp} value={formatCurrency(summary.yearlyTotal)} hint="Active and Renew" loading={loading} />
          <StatTile label="Active" icon={CheckCircle} value={summary.activeCount} hint="Still running" loading={loading} />
          <StatTile
            label="Renews soon"
            icon={Bell}
            value={renewsSoonCount}
            hint="In the next 7 days"
            tone={renewsSoonCount > 0 ? 'warning' : 'default'}
            loading={loading}
          />
        </div>

        <section aria-labelledby="subs-heading" className="rounded-md border border-border bg-card">
          <header className="flex items-center gap-2 border-b border-border px-4 py-3 md:px-6">
            <h2 id="subs-heading" className="text-h2 text-foreground">All subscriptions</h2>
            {!loading && !loadFailed && (
              <span className="text-caption tabular-nums text-muted-foreground">{subscriptions.length}</span>
            )}
          </header>

          {loading ? (
            <div className="space-y-2 p-4 md:p-6">
              {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          ) : loadFailed ? (
            <div className="flex items-center justify-between gap-4 p-4 md:p-6">
              <p className="text-sm text-muted-foreground">Subscriptions didn’t load.</p>
              <Button variant="outline" onClick={() => void loadData()}>Retry</Button>
            </div>
          ) : subscriptions.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="No subscriptions yet"
              description="Add one and its charges show up in Money Ledger."
              action={<Button onClick={openAdd}><Plus className="h-4 w-4" aria-hidden />Add subscription</Button>}
            />
          ) : (
            <ul className="divide-y divide-border">
              {displaySubscriptions.map((sub) => {
                const [when, whenSub] = whenLines(sub);
                // Active is the norm, and Ended is already in the date column: only the
                // other states get a badge.
                const badge = sub.ended || sub.status === 'active' ? null : getStatusLabel(sub.status);
                return (
                  <li key={sub.id} className="flex items-center gap-2 pr-2 transition-colors hover:bg-secondary/60 md:pr-4">
                    <button
                      type="button"
                      onClick={() => handleEdit(sub)}
                      className="flex min-h-14 min-w-0 flex-1 items-center gap-4 py-3 pl-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:pl-6"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={sub.ended ? 'truncate font-medium text-muted-foreground' : 'truncate font-medium text-foreground'}>
                            {sub.name}
                          </span>
                          {sub.category && (
                            <span className="hidden shrink-0 sm:inline-flex">
                              <TagBadge
                                tag={{
                                  id: sub.category.id,
                                  user_id: sub.category.user_id,
                                  name: sub.category.name,
                                  color: sub.category.color,
                                  usage_count: 0,
                                  created_at: sub.category.created_at
                                }}
                                size="sm"
                                clickable={false}
                              />
                            </span>
                          )}
                        </div>
                        <p className="text-caption tabular-nums text-muted-foreground">{formatAmount(sub.amount, sub.billing_cycle)}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm text-foreground">{when}</p>
                        {whenSub && <p className="text-caption tabular-nums text-muted-foreground">{whenSub}</p>}
                      </div>
                      <span className="hidden w-24 shrink-0 justify-end sm:flex">
                        {badge && <Badge variant={STATUS_VARIANT[sub.status] ?? 'neutral'}>{badge}</Badge>}
                      </span>
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="shrink-0" aria-label={`More actions for ${sub.name}`}>
                          <MoreHorizontal className="h-4 w-4" aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => handleEdit(sub)}>
                          <Pencil className="h-4 w-4" aria-hidden />
                          Edit
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => setPendingDelete(sub)} className="text-destructive focus:text-destructive">
                          <Trash2 className="h-4 w-4" aria-hidden />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(o) => { if (!o) setPendingDelete(null); }}
        onConfirm={() => { if (pendingDelete) void handleDelete(pendingDelete); setPendingDelete(null); }}
        title={`Delete ${quoted(pendingDelete?.name, 'this subscription')}?`}
        description="Its past charges leave Money Ledger too."
        confirmText="Delete subscription"
      />
    </PageShell>
  );
};

export default Subscriptions;
