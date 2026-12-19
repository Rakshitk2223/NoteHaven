import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Cake, Pencil } from 'lucide-react';
import { PageShell } from '@/components/PageShell';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState } from '@/components/ui/empty-state';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  ListToolbar, ListSkeleton, NoMatches, LoadError, ListRows, ListRow, RowMenu,
} from '@/components/ListPage';
import { useListQuery, optimistic } from '@/hooks/use-list-query';
import { cn } from '@/lib/utils';
import { parseYMD, formatDateForDisplay } from '@/lib/date-utils';
import { birthdayYMD, hasBirthYear, NO_BIRTH_YEAR } from '@/lib/birthday-year';
import { quoted } from '@/components/confirm-copy';

interface Birthday { id: number; name: string; date_of_birth: string; }

const BIRTHDAYS_KEY = ['birthdays', 'list'];

async function fetchBirthdays(): Promise<Birthday[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not signed in');
  const { data, error } = await supabase
    .from('birthdays')
    .select('id, name, date_of_birth')
    .eq('user_id', user.id)
    .order('date_of_birth', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// Western zodiac from month (1-12) + day, as a word (no zodiac emoji: UI-RULES §11).
// lastDay[m-1] = last day the sign that *ends* in month m occupies; past it, the next begins.
const ZODIAC_SIGNS = ['Capricorn', 'Aquarius', 'Pisces', 'Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn'];
const ZODIAC_LASTDAY = [19, 18, 20, 19, 20, 20, 22, 22, 21, 22, 21, 21];
const zodiacFor = (month: number, day: number) => ZODIAC_SIGNS[day > ZODIAC_LASTDAY[month - 1] ? month : month - 1];

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

/** Days until the next birthday (0 = today). */
const daysUntil = (iso: string) => {
  const base = parseYMD(iso);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const target = new Date(now.getFullYear(), base.getMonth(), base.getDate());
  if (target.getTime() < now.getTime()) target.setFullYear(now.getFullYear() + 1);
  return Math.round((target.getTime() - now.getTime()) / 86_400_000);
};

/** The age the person turns on their NEXT birthday. */
const turningAge = (iso: string) => {
  const base = parseYMD(iso);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const thisYear = new Date(now.getFullYear(), base.getMonth(), base.getDate());
  return (thisYear.getTime() < now.getTime() ? now.getFullYear() + 1 : now.getFullYear()) - base.getFullYear();
};

/** "12/03/1990 · turns 37", or just "12 Mar" for a birthday saved without a year. */
const birthLine = (dob: string) =>
  hasBirthYear(dob)
    ? `${formatDateForDisplay(dob)} · turns ${turningAge(dob)}`
    : parseYMD(dob).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

const whenLabel = (days: number) => (days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`);

function Avatar({ name, large }: { name: string; large?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-full bg-secondary font-semibold text-muted-foreground',
        large ? 'h-14 w-14 text-lg' : 'h-9 w-9 text-caption',
      )}
    >
      {initials(name)}
    </span>
  );
}

const Birthdays = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: birthdays, setData: setBirthdays, isPending: loading, isError, refetch } = useListQuery<Birthday>(BIRTHDAYS_KEY, fetchBirthdays);

  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [newName, setNewName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!newName.trim() || selectedMonth === null || selectedDay === null || saving) return;

    // Clamp the day to the month: Jan 31 then February built "2000-02-31", a raw Postgres error.
    const lastDay = new Date(selectedYear ?? NO_BIRTH_YEAR, selectedMonth, 0).getDate();
    const day = Math.min(selectedDay, lastDay);
    // No year picked → the "no year" sentinel (lib/birthday-year).
    const dateString = birthdayYMD(selectedYear, selectedMonth, day);

    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error('Not signed in');
      if (editingId == null) {
        const { data, error } = await supabase
          .from('birthdays')
          .insert([{ user_id: user.id, name: newName.trim(), date_of_birth: dateString }])
          .select('id, name, date_of_birth')
          .single();
        if (error) throw error;
        setBirthdays((prev) => [...prev, data]);
      } else {
        const { data, error } = await supabase
          .from('birthdays')
          .update({ name: newName.trim(), date_of_birth: dateString })
          .eq('id', editingId)
          .select('id, name, date_of_birth')
          .single();
        if (error) throw error;
        setBirthdays((prev) => prev.map((b) => (b.id === editingId ? data : b)));
      }
      setShowModal(false);
    } catch (err) {
      toast({ title: "Couldn't save", description: err instanceof Error ? err.message : 'Try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const id = deleteId;
    setDeleteId(null);
    if (id == null) return;
    try {
      await optimistic<Birthday>(qc, BIRTHDAYS_KEY, (rows) => rows.filter((b) => b.id !== id), async () => {
        const { error } = await supabase.from('birthdays').delete().eq('id', id);
        if (error) throw error;
      });
      toast({ title: 'Deleted' });
    } catch {
      toast({ title: "Couldn't delete", description: 'Check your connection and try again.', variant: 'destructive' });
    }
  };

  // The nearest birthday (the hero), still-to-come this month, then everyone else by
  // who's soonest; each person appears once.
  const groups = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const withMeta = birthdays.map((b) => ({ ...b, days: daysUntil(b.date_of_birth), date: parseYMD(b.date_of_birth) }));
    const bySoonest = [...withMeta].sort((a, b) => a.days - b.days);
    const next = bySoonest[0] ?? null;
    const thisMonth = withMeta
      .filter((b) => b.date.getMonth() === now.getMonth() && b.date.getDate() >= now.getDate() && b.id !== next?.id)
      .sort((a, b) => a.date.getDate() - b.date.getDate());
    const shown = new Set([next?.id, ...thisMonth.map((b) => b.id)]);
    return { next, thisMonth, rest: bySoonest.filter((b) => !shown.has(b.id)) };
  }, [birthdays]);

  const filteredBirthdays = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return birthdays
      .filter((b) => b.name.toLowerCase().includes(q))
      .sort((a, b) => daysUntil(a.date_of_birth) - daysUntil(b.date_of_birth));
  }, [birthdays, searchQuery]);

  // Changing the year or month can invalidate the chosen day (Jan 31 -> Feb).
  // Clamp it so the dropdown never displays a day the month doesn't have.
  const clampDay = (year: number, month: number, day: number | null) =>
    day === null ? null : Math.min(day, new Date(year, month, 0).getDate());

  // A missing year counts as a leap year, so 29 Feb stays pickable.
  const selectYear = (year: number | null) => {
    setSelectedYear(year);
    if (selectedMonth !== null) setSelectedDay((d) => clampDay(year ?? NO_BIRTH_YEAR, selectedMonth, d));
  };

  const selectMonth = (month: number) => {
    setSelectedMonth(month);
    setSelectedDay((d) => clampDay(selectedYear ?? NO_BIRTH_YEAR, month, d));
  };

  const openAddModal = () => {
    setEditingId(null);
    setNewName('');
    setSelectedYear(null);
    setSelectedMonth(null);
    setSelectedDay(null);
    setShowModal(true);
  };

  const openEditModal = (b: Birthday) => {
    setEditingId(b.id);
    setNewName(b.name);
    const parts = b.date_of_birth.split('-');
    // A no-year birthday opens with the year blank; saving it unchanged keeps it no-year.
    setSelectedYear(hasBirthYear(b.date_of_birth) ? Number(parts[0]) : null);
    setSelectedMonth(Number(parts[1]));
    setSelectedDay(Number(parts[2]));
    setShowModal(true);
  };

  // Generate years, months, days
  const years = Array.from({ length: 126 }, (_, i) => new Date().getFullYear() - i);
  const months = [
    { value: 1, label: 'January' }, { value: 2, label: 'February' }, { value: 3, label: 'March' },
    { value: 4, label: 'April' }, { value: 5, label: 'May' }, { value: 6, label: 'June' },
    { value: 7, label: 'July' }, { value: 8, label: 'August' }, { value: 9, label: 'September' },
    { value: 10, label: 'October' }, { value: 11, label: 'November' }, { value: 12, label: 'December' }
  ];
  const daysInMonth = selectedMonth
    ? new Date(selectedYear ?? NO_BIRTH_YEAR, selectedMonth, 0).getDate()
    : 31;
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const renderRow = (b: Birthday) => {
    const days = daysUntil(b.date_of_birth);
    return (
      <ListRow
        key={b.id}
        onOpen={() => openEditModal(b)}
        leading={<Avatar name={b.name} />}
        title={b.name}
        meta={birthLine(b.date_of_birth)}
        aside={(
          <span className={cn('text-caption tabular-nums', days === 0 ? 'font-semibold text-success' : days <= 7 ? 'text-warning' : 'text-muted-foreground')}>
            {whenLabel(days)}
          </span>
        )}
        actions={(
          <RowMenu
            name={b.name}
            actions={[
              { label: 'Edit', icon: Pencil, onSelect: () => openEditModal(b) },
              { label: 'Delete', icon: Trash2, onSelect: () => setDeleteId(b.id), destructive: true },
            ]}
          />
        )}
      />
    );
  };

  const next = groups.next;
  const listEmpty = !loading && !isError && birthdays.length === 0;

  return (
    <PageShell
      title="Birthdays"
      icon={Cake}
      maxWidth="5xl"
      subtitle={birthdays.length > 0 ? `${birthdays.length} ${birthdays.length === 1 ? 'person' : 'people'}` : undefined}
      hideSearch
      // With nobody saved, the empty state carries the one Add.
      actions={listEmpty ? undefined : <Button onClick={openAddModal}><Plus className="h-4 w-4" aria-hidden />Add birthday</Button>}
      mobileActions={listEmpty ? undefined : (
        <Button size="icon" onClick={openAddModal} aria-label="Add birthday"><Plus className="h-5 w-5" aria-hidden /></Button>
      )}
    >
      <div className="space-y-6">
        {birthdays.length > 0 && (
          <ListToolbar search={searchQuery} onSearch={setSearchQuery} searchLabel="Search by name" />
        )}

        {loading ? (
          <ListSkeleton variant="rows" />
        ) : isError ? (
          <LoadError what="birthdays" onRetry={() => void refetch()} />
        ) : birthdays.length === 0 ? (
          <EmptyState
            icon={Cake}
            title="No birthdays yet"
            description="Add the people you don't want to forget. The year is optional."
            action={<Button onClick={openAddModal}><Plus className="h-4 w-4" aria-hidden />Add birthday</Button>}
          />
        ) : searchQuery.trim() ? (
          filteredBirthdays.length === 0
            ? <NoMatches noun="people" onClear={() => setSearchQuery('')}>Nobody matches “{searchQuery.trim()}”.</NoMatches>
            : <ListRows label="Search results">{filteredBirthdays.map(renderRow)}</ListRows>
        ) : (
          <>
            {next && (
              <section aria-labelledby="next-birthday">
                <button
                  type="button"
                  onClick={() => openEditModal(next)}
                  className="flex w-full items-center gap-4 rounded-md border border-border bg-card p-4 text-left transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:p-6"
                >
                  <Avatar name={next.name} large />
                  <div className="min-w-0 flex-1">
                    <span id="next-birthday" className="block text-label text-muted-foreground">Next birthday</span>
                    <span className="block truncate text-h2 text-foreground">{next.name}</span>
                    <span className="block truncate text-caption text-muted-foreground">
                      {birthLine(next.date_of_birth)} · {zodiacFor(next.date.getMonth() + 1, next.date.getDate())}
                    </span>
                  </div>
                  <div className="shrink-0 text-right">
                    {next.days === 0 ? (
                      <span className="block text-h2 text-success">Today</span>
                    ) : (
                      <>
                        <span className="block text-2xl font-bold tabular-nums text-foreground">{next.days}</span>
                        <span className="block text-caption text-muted-foreground">{next.days === 1 ? 'day' : 'days'} away</span>
                      </>
                    )}
                  </div>
                </button>
              </section>
            )}

            {groups.thisMonth.length > 0 && (
              <section aria-labelledby="bd-this-month" className="space-y-2">
                <h2 id="bd-this-month" className="text-label text-muted-foreground">Later this month</h2>
                <ListRows>{groups.thisMonth.map(renderRow)}</ListRows>
              </section>
            )}

            {groups.rest.length > 0 && (
              <section aria-labelledby="bd-later" className="space-y-2">
                <h2 id="bd-later" className="text-label text-muted-foreground">Coming up</h2>
                <ListRows>{groups.rest.map(renderRow)}</ListRows>
              </section>
            )}
          </>
        )}
      </div>

      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className="sm:max-w-[480px]">
          <form onSubmit={handleSave} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editingId == null ? 'Add birthday' : 'Edit birthday'}</DialogTitle>
              <DialogDescription>Leave the year out if you don't know it.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="bd-name">Name</Label>
              <Input id="bd-name" autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Their name" />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-label">Birthday</legend>
              <div className="grid grid-cols-[1.4fr_1fr_1.2fr] gap-2">
                <Select value={selectedMonth?.toString()} onValueChange={(v) => selectMonth(Number(v))}>
                  <SelectTrigger aria-label="Month"><SelectValue placeholder="Month" /></SelectTrigger>
                  <SelectContent>
                    {months.map((m) => <SelectItem key={m.value} value={m.value.toString()}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={selectedDay?.toString()} onValueChange={(v) => setSelectedDay(Number(v))} disabled={!selectedMonth}>
                  <SelectTrigger aria-label="Day"><SelectValue placeholder="Day" /></SelectTrigger>
                  <SelectContent className="max-h-[300px]">
                    {days.map((d) => <SelectItem key={d} value={d.toString()}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
                {/* Optional: a birthday without a year stores NO_BIRTH_YEAR and shows no age. */}
                <Select value={selectedYear?.toString() ?? 'none'} onValueChange={(v) => selectYear(v === 'none' ? null : Number(v))}>
                  <SelectTrigger aria-label="Year (optional)"><SelectValue placeholder="Year" /></SelectTrigger>
                  <SelectContent className="max-h-[300px]">
                    <SelectItem value="none">No year</SelectItem>
                    {years.map((y) => <SelectItem key={y} value={y.toString()}>{y}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </fieldset>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setShowModal(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || !newName.trim() || !selectedMonth || !selectedDay}>
                {saving ? 'Saving…' : editingId == null ? 'Add birthday' : 'Save'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteId !== null}
        onOpenChange={(open) => { if (!open) setDeleteId(null); }}
        onConfirm={handleDelete}
        title={`Delete ${quoted(birthdays.find((b) => b.id === deleteId)?.name, 'this birthday')}?`}
        description="Their birthday is removed for good."
        confirmText="Delete birthday"
      />
    </PageShell>
  );
};

export default Birthdays;
