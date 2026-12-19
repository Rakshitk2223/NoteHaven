import { useCallback, useMemo, useState } from 'react';
import { addDays, format } from 'date-fns';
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
import {
  ListToolbar, ListSkeleton, NoMatches, LoadError, ListRows, ListRow, RowMenu,
} from '@/components/ListPage';
import { useListQuery } from '@/hooks/use-list-query';
import { useDeleteWithUndo } from '@/hooks/use-delete-with-undo';
import { cn } from '@/lib/utils';
import { useAfterPaint } from '@/hooks/use-after-paint';
import { parseYMD, formatDateForDisplay } from '@/lib/date-utils';
import { birthdayYMD, hasBirthYear, parseBirthYear, NO_BIRTH_YEAR } from '@/lib/birthday-year';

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

async function removeBirthday(b: Birthday): Promise<void> {
  const { error } = await supabase.from('birthdays').delete().eq('id', b.id);
  if (error) throw error;
}

/** Undo a delete: the same person and date again (a new id; nothing else points at it). */
async function restoreBirthday(b: Birthday): Promise<Birthday> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not signed in');
  const { data, error } = await supabase
    .from('birthdays')
    .insert([{ user_id: user.id, name: b.name, date_of_birth: b.date_of_birth }])
    .select('id, name, date_of_birth')
    .single();
  if (error) throw error;
  return data;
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
  const { data: birthdays, setData: setBirthdays, isPending: loading, isError, refetch } = useListQuery<Birthday>(BIRTHDAYS_KEY, fetchBirthdays);

  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [newName, setNewName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [saving, setSaving] = useState(false);
  // The year is typed (blank = no year); it was a 126-item Select.
  const [yearText, setYearText] = useState('');
  const [yearTouched, setYearTouched] = useState(false);
  const yearParse = parseBirthYear(yearText, new Date().getFullYear());
  const selectedYear = yearParse.ok ? yearParse.year : null;
  const yearError = 'error' in yearParse && (yearTouched || yearText.trim().length >= 4) ? yearParse.error : null;
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!newName.trim() || selectedMonth === null || selectedDay === null || saving) return;
    if (!yearParse.ok) { setYearTouched(true); return; }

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
      console.error('Birthday save failed:', err);
      toast({ title: "Couldn't save", description: 'Check your connection and try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const deleteBirthday = useDeleteWithUndo<Birthday>(BIRTHDAYS_KEY, { remove: removeBirthday, restore: restoreBirthday, deleted: 'Birthday deleted' });

  // The nearest birthday (the hero: everyone who shares that day), still-to-come this
  // month, then everyone else under the month of their next birthday; each person once.
  const groups = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const withMeta = birthdays.map((b) => ({ ...b, days: daysUntil(b.date_of_birth), date: parseYMD(b.date_of_birth) }));
    const bySoonest = [...withMeta].sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
    const next = bySoonest.length ? bySoonest.filter((b) => b.days === bySoonest[0].days) : [];
    const nextIds = new Set(next.map((b) => b.id));
    const thisMonth = withMeta
      .filter((b) => b.date.getMonth() === now.getMonth() && b.date.getDate() >= now.getDate() && !nextIds.has(b.id))
      .sort((a, b) => a.date.getDate() - b.date.getDate() || a.name.localeCompare(b.name));
    const shown = new Set([...nextIds, ...thisMonth.map((b) => b.id)]);
    const months: { key: string; label: string; people: typeof withMeta }[] = [];
    for (const b of bySoonest) {
      if (shown.has(b.id)) continue;
      const on = addDays(now, b.days);
      const key = `${on.getFullYear()}-${on.getMonth()}`;
      if (months.at(-1)?.key !== key) {
        months.push({ key, label: format(on, on.getFullYear() === now.getFullYear() ? 'MMMM' : 'MMMM yyyy'), people: [] });
      }
      months[months.length - 1].people.push(b);
    }
    return { next, thisMonth, months };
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
  const typeYear = (text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, 4);
    setYearText(digits);
    const parsed = parseBirthYear(digits, new Date().getFullYear());
    if (parsed.ok && selectedMonth !== null) setSelectedDay((d) => clampDay(parsed.year ?? NO_BIRTH_YEAR, selectedMonth, d));
  };

  const selectMonth = (month: number) => {
    setSelectedMonth(month);
    setSelectedDay((d) => clampDay(selectedYear ?? NO_BIRTH_YEAR, month, d));
  };

  // Stable (setters only), so the memoized list below survives a dialog opening.
  const openAddModal = useCallback(() => {
    setEditingId(null);
    setNewName('');
    setYearText('');
    setYearTouched(false);
    setSelectedMonth(null);
    setSelectedDay(null);
    setShowModal(true);
  }, []);

  const openEditModal = useCallback((b: Birthday) => {
    setEditingId(b.id);
    setNewName(b.name);
    const parts = b.date_of_birth.split('-');
    // A no-year birthday opens with the year blank; saving it unchanged keeps it no-year.
    setYearText(hasBirthYear(b.date_of_birth) ? parts[0] : '');
    setYearTouched(false);
    setSelectedMonth(Number(parts[1]));
    setSelectedDay(Number(parts[2]));
    setShowModal(true);
  }, []);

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

  const listEmpty = !loading && !isError && birthdays.length === 0;

  // The list is memoized: opening the edit dialog re-rendered every row (and its ⋯ menu),
  // about 200 ms at 4x CPU in the FEEL pass. Now a dialog opening renders only the dialog.
  const listView = useMemo(() => {
    const next = groups.next;
    const nextDays = next[0]?.days ?? 0;
    const daysAway = nextDays === 0 ? (
      <span className="block text-h2 text-success">Today</span>
    ) : (
      <>
        <span className="block text-2xl font-bold tabular-nums text-foreground">{nextDays}</span>
        <span className="block text-caption text-muted-foreground">{nextDays === 1 ? 'day' : 'days'} away</span>
      </>
    );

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
                { label: 'Delete', icon: Trash2, onSelect: () => void deleteBirthday(b), destructive: true },
              ]}
            />
          )}
        />
      );
    };

    return (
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
                {next.length === 1 && (
                  <section aria-labelledby="next-birthday">
                    <button
                      type="button"
                      onClick={() => openEditModal(next[0])}
                      className="flex w-full items-center gap-4 rounded-md border border-border bg-card p-4 text-left transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:p-6"
                    >
                      <Avatar name={next[0].name} large />
                      <div className="min-w-0 flex-1">
                        <span id="next-birthday" className="block text-label text-muted-foreground">Next birthday</span>
                        <span className="block truncate text-h2 text-foreground">{next[0].name}</span>
                        <span className="block truncate text-caption text-muted-foreground">
                          {birthLine(next[0].date_of_birth)} · {zodiacFor(next[0].date.getMonth() + 1, next[0].date.getDate())}
                        </span>
                      </div>
                      <div className="shrink-0 text-right">{daysAway}</div>
                    </button>
                  </section>
                )}

                {/* Two or more on the same day: one card, everyone named, each opens their own edit. */}
                {next.length > 1 && (
                  <section aria-labelledby="next-birthday" className="rounded-md border border-border bg-card p-4 md:p-6">
                    <div className="mb-2 flex items-start justify-between gap-4">
                      <span id="next-birthday" className="text-label text-muted-foreground">
                        Next birthdays · {next.length} on {format(next[0].date, 'd MMMM')}
                      </span>
                      <div className="shrink-0 text-right">{daysAway}</div>
                    </div>
                    <ul className="divide-y divide-border">
                      {next.map((b) => (
                        <li key={b.id}>
                          <button
                            type="button"
                            onClick={() => openEditModal(b)}
                            className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-4 rounded-sm px-2 py-2 text-left transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Avatar name={b.name} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-h2 text-foreground">{b.name}</span>
                              <span className="block truncate text-caption text-muted-foreground">{birthLine(b.date_of_birth)}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {groups.thisMonth.length > 0 && (
                  <section aria-labelledby="bd-this-month" className="space-y-2">
                    <h2 id="bd-this-month" className="text-label text-muted-foreground">Later this month</h2>
                    <ListRows>{groups.thisMonth.map(renderRow)}</ListRows>
                  </section>
                )}

                {groups.months.map((m) => (
                  <section key={m.key} aria-labelledby={`bd-${m.key}`} className="space-y-2">
                    <h2 id={`bd-${m.key}`} className="text-label text-muted-foreground">{m.label}</h2>
                    <ListRows>{m.people.map(renderRow)}</ListRows>
                  </section>
                ))}
              </>
            )}
          </div>
    );
  }, [birthdays, groups, filteredBirthdays, searchQuery, loading, isError, refetch, openAddModal, openEditModal, deleteBirthday]);

  const bodyReady = useAfterPaint(showModal);

  return (
    <PageShell
      title="Birthdays"
      icon={Cake}
      maxWidth="5xl"
      subtitle={birthdays.length > 0 ? `${birthdays.length} ${birthdays.length === 1 ? 'person' : 'people'}` : undefined}
      hideSearch
      // With nobody saved, the empty state carries the one Add.
      actions={listEmpty || isError ? undefined : <Button onClick={openAddModal}><Plus className="h-4 w-4" aria-hidden />Add birthday</Button>}
      mobileActions={listEmpty || isError ? undefined : (
        <Button size="icon" onClick={openAddModal} aria-label="Add birthday"><Plus className="h-5 w-5" aria-hidden /></Button>
      )}
    >
      {listView}

      <Dialog open={showModal} onOpenChange={setShowModal}>
        {/* The form mounts a frame late: focus the dialog, not the footer's Cancel. Add then focuses Name. */}
        <DialogContent
          className="sm:max-w-[480px]"
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}
        >
          <form onSubmit={handleSave} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editingId == null ? 'Add birthday' : 'Edit birthday'}</DialogTitle>
              <DialogDescription>Leave the year out if you don't know it.</DialogDescription>
            </DialogHeader>
            {!bodyReady ? <div className="h-[171px]" aria-hidden /> : (<>
            <div className="space-y-2">
              <Label htmlFor="bd-name">Name</Label>
              <Input id="bd-name" autoFocus={editingId === null} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Their name" />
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
                <Input
                  aria-label="Year (optional)"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={4}
                  placeholder="Year"
                  value={yearText}
                  onChange={(e) => typeYear(e.target.value)}
                  onBlur={() => setYearTouched(true)}
                  aria-invalid={yearError ? true : undefined}
                  aria-describedby="bd-year-help"
                  className={cn(yearError && 'border-destructive focus-visible:ring-destructive')}
                />
              </div>
              <p id="bd-year-help" className={cn('text-caption', yearError ? 'text-destructive' : 'text-muted-foreground')}>
                {yearError ?? 'Year is optional.'}
              </p>
            </fieldset>
            </>)}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setShowModal(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || !newName.trim() || !selectedMonth || !selectedDay || !yearParse.ok}>
                {saving ? 'Saving…' : editingId == null ? 'Add birthday' : 'Save'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

    </PageShell>
  );
};

export default Birthdays;
