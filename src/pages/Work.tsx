import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Briefcase, Plus, Trash2, Users, Pencil, ExternalLink } from 'lucide-react';
import { PageShell } from '@/components/PageShell';
import { StatTile } from '@/components/StatTile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/DatePicker';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/ui/empty-state';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import { CompactTagSelector } from '@/components/CompactTagSelector';
import { TagBadge } from '@/components/TagBadge';
import { PeopleInput } from '@/components/work/PeopleInput';
import { Segmented } from '@/components/settings/primitives';
import {
  ListToolbar, Pill, ListSkeleton, NoMatches, LoadError, SetupNeeded, ListRows, ListRow, RowMenu, type MenuAction,
} from '@/components/ListPage';
import { useRememberedState, oneOf } from '@/hooks/use-remembered-state';
import { useListQuery, optimistic } from '@/hooks/use-list-query';
import { useDeleteWithUndo } from '@/hooks/use-delete-with-undo';
import { cn } from '@/lib/utils';
import {
  listWorkProjects, createWorkProject, updateWorkProject, deleteWorkProject, restoreWorkProject,
  computeStats, knownPeople, knownTeams, availableMonths, formatMonth, formatDuration,
  durationInDays, currentMonth, monthStart, toMonthInput,
  isMissingTableError, STATUS_META, STATUS_ORDER, DURATION_UNITS,
  type WorkProject, type WorkDraft, type WorkStatus, type DurationUnit,
} from '@/lib/work';
import {
  fetchUserTags, fetchTagsForWorkProjects, setWorkProjectTags, createTag, type Tag,
} from '@/lib/tags';
import { withScheme } from '@/lib/url';
import { parseYMD, dateToYMD } from '@/lib/date-utils';

type StatusFilter = 'all' | WorkStatus;
type SortKey = 'newest' | 'longest' | 'people' | 'name';
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'longest', label: 'Longest first' },
  { value: 'people', label: 'Most people' },
  { value: 'name', label: 'A–Z' },
];

type Project = WorkProject & { tags: Tag[] };
const WORK_KEY = ['work', 'list'];

/** Projects with their tags; a tag failure shouldn't blank the projects. */
async function loadProjects(): Promise<Project[]> {
  const projects = await listWorkProjects();
  const tags = await fetchTagsForWorkProjects(projects.map((p) => p.id)).catch(() => ({} as Record<number, Tag[]>));
  return projects.map((p) => ({ ...p, tags: tags[p.id] ?? [] }));
}

/** Undo a delete: the project row again, then its tag links (best-effort: the project itself is what matters). */
async function restoreProject(p: Project): Promise<Project> {
  const { tags, ...row } = p;
  const saved = await restoreWorkProject(row);
  if (tags.length > 0) await setWorkProjectTags(saved.id, tags.map((t) => t.id)).catch(() => { /* tags can be re-added from Edit */ });
  return { ...saved, tags };
}

/** "for Priya Menon, Arjun Rao +2 · Field Ops" — the line that makes this a help log. */
const helpedLine = (p: WorkProject) => {
  const lead = p.helped.slice(0, 2).join(', ');
  const extra = p.helped.length - Math.min(p.helped.length, 2);
  return [lead ? `for ${lead}${extra > 0 ? ` +${extra}` : ''}` : null, p.team || null].filter(Boolean).join(' · ');
};

// --- Form draft ----------------------------------------------------------------
interface FormDraft {
  name: string;
  helped: string[];
  description: string;
  month: string;            // YYYY-MM, from the month DatePicker
  duration_value: string;   // raw input, parsed on save
  duration_unit: DurationUnit;
  hours: string;
  team: string;
  link: string;
  status: WorkStatus;
}

const emptyForm = (): FormDraft => ({
  name: '', helped: [], description: '', month: toMonthInput(currentMonth()),
  duration_value: '', duration_unit: 'weeks', hours: '', team: '', link: '', status: 'active',
});

const projectToForm = (p: WorkProject): FormDraft => ({
  name: p.name,
  helped: [...p.helped],
  description: p.description ?? '',
  month: toMonthInput(p.month),
  duration_value: p.duration_value != null ? String(p.duration_value) : '',
  duration_unit: (p.duration_unit as DurationUnit | null) ?? 'weeks',
  hours: p.hours != null ? String(p.hours) : '',
  team: p.team ?? '',
  link: p.link ?? '',
  status: p.status as WorkStatus,
});

const parseNum = (raw: string): number | null => {
  const n = Number(raw.replace(/[,\s]/g, ''));
  return raw.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : null;
};

const formToDraft = (f: FormDraft): WorkDraft => {
  const durationValue = parseNum(f.duration_value);
  return {
    name: f.name,
    helped: f.helped,
    description: f.description,
    month: monthStart(f.month),
    duration_value: durationValue != null && durationValue > 0 ? Math.round(durationValue) : null,
    duration_unit: durationValue != null && durationValue > 0 ? f.duration_unit : null,
    hours: parseNum(f.hours),
    team: f.team,
    link: withScheme(f.link),
    status: f.status,
  };
};

/**
 * The Save button is gated on the name and the month. `helped` is required too, but it
 * commits token-by-token (Enter / comma / blur), so gating the button on it left
 * Save looking dead while a name sat uncommitted in the input. It is validated
 * on submit instead, with an inline message. A cleared month input is '' and was
 * saved as "-01" ("invalid input syntax for type date").
 */
const canSubmit = (f: FormDraft) => f.name.trim().length > 0 && /^\d{4}-\d{2}$/.test(f.month);


const Work = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  // Projects is the only live tab today (People is a placeholder, see docs/BACKLOG.md).
  const [activeTab, setActiveTab] = useState<string>('projects');

  const {
    data: projects, setData: setProjects, isPending: loading, isError, error, refetch,
  } = useListQuery<Project>(WORK_KEY, loadProjects);
  const missingTable = isError && isMissingTableError(error);
  // Same key and loader as Library's tag list, so both share one cached copy.
  const { data: allTags } = useListQuery<Tag>(['tags'], fetchUserTags, { fresh: false });

  const [search, setSearch] = useState('');
  // Filters and sort are remembered per page (localStorage listView:work:*).
  const [status, setStatus] = useRememberedState<StatusFilter>('listView:work:status', 'all', oneOf<StatusFilter>('all', 'active', 'delivered', 'on_hold'));
  const [month, setMonth] = useRememberedState<string>('listView:work:month', 'all', (v): v is string => v === 'all' || (typeof v === 'string' && /^\d{4}-\d{2}/.test(v)));
  const [sort, setSort] = useRememberedState<SortKey>('listView:work:sort', 'newest', oneOf<SortKey>('newest', 'longest', 'people', 'name'));

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [form, setForm] = useState<FormDraft>(emptyForm());
  const [formTags, setFormTags] = useState<Tag[]>([]);
  const [saving, setSaving] = useState(false);
  const [peopleError, setPeopleError] = useState<string | null>(null);

  // ?new=1 (from the command palette) opens the editor once the fetch settles, so it
  // can't open over the setup panel and the name/team suggestions are there.
  useEffect(() => {
    if (loading || missingTable) return;
    if (searchParams.get('new') === '1') {
      openAdd();
      setSearchParams({}, { replace: true });
    }
    // ?project=<id> (from a tag page) opens that project's editor.
    const pid = Number(searchParams.get('project'));
    if (pid) {
      const p = projects.find((x) => x.id === pid);
      if (p) openEdit(p);
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, loading, missingTable]);

  const stats = useMemo(() => computeStats(projects), [projects]);
  const people = useMemo(() => knownPeople(projects), [projects]);
  const teams = useMemo(() => knownTeams(projects), [projects]);
  const months = useMemo(() => availableMonths(projects), [projects]);
  // A remembered month with no projects left would filter to nothing with no visible cause.
  useEffect(() => {
    if (!loading && month !== 'all' && !months.includes(month)) setMonth('all');
  }, [loading, month, months, setMonth]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (status !== 'all' && p.status !== status) return false;
      if (month !== 'all' && p.month !== month) return false;
      if (!q) return true;
      // Search covers the people too: "what did I do for Priya" is the point.
      return (
        p.name.toLowerCase().includes(q) ||
        (p.description ?? '').toLowerCase().includes(q) ||
        (p.team ?? '').toLowerCase().includes(q) ||
        p.helped.some((person) => person.toLowerCase().includes(q))
      );
    });

    const sorted = [...list];
    switch (sort) {
      case 'longest': sorted.sort((a, b) => durationInDays(b) - durationInDays(a)); break;
      case 'people':  sorted.sort((a, b) => b.helped.length - a.helped.length); break;
      case 'name':    sorted.sort((a, b) => a.name.localeCompare(b.name)); break;
      // 'newest': month DESC, then newest created, so a project just moved to another month moves too.
      default: sorted.sort((a, b) => b.month.localeCompare(a.month) || (b.created_at ?? '').localeCompare(a.created_at ?? '')); break;
    }
    return sorted;
  }, [projects, search, status, month, sort]);

  const clearFilters = () => { setSearch(''); setStatus('all'); setMonth('all'); };

  const openAdd = () => {
    setEditing(null);
    setForm(emptyForm());
    setFormTags([]);
    setPeopleError(null);
    setDialogOpen(true);
  };

  const openEdit = (project: Project) => {
    setEditing(project);
    setForm(projectToForm(project));
    setFormTags(project.tags);
    setPeopleError(null);
    setDialogOpen(true);
  };

  /** Negative tag ids are unsaved tags created inline by CompactTagSelector: they get a real row first. */
  const persistTags = async (projectId: number, selected: Tag[]): Promise<Tag[]> => {
    const resolved = await Promise.all(
      selected.map(async (tag) => (tag.id < 0 ? await createTag(tag.name, tag.color) : tag)),
    );
    await setWorkProjectTags(projectId, resolved.map((t) => t.id));
    return resolved;
  };

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSubmit(form) || saving) return;
    if (form.helped.length === 0) {
      setPeopleError('Add at least one person you helped.');
      return;
    }
    setPeopleError(null);
    setSaving(true);
    try {
      const draft = formToDraft(form);
      const saved = editing
        ? await updateWorkProject(editing.id, draft)
        : await createWorkProject(draft);

      // Tags are a separate table: a failure here shouldn't lose the project.
      let resolvedTags = formTags;
      try {
        resolvedTags = await persistTags(saved.id, formTags);
      } catch {
        toast({ title: 'Project saved, tags not saved', description: 'Open it and add the tags again.', variant: 'destructive' });
      }

      const row: Project = { ...saved, tags: resolvedTags };
      setProjects((prev) => (editing ? prev.map((p) => (p.id === row.id ? row : p)) : [row, ...prev]));
      if (formTags.some((t) => t.id < 0)) void qc.invalidateQueries({ queryKey: ['tags'] });
      setDialogOpen(false);
    } catch (err) {
      console.error('Work save failed:', err);
      toast({ title: "Couldn't save", description: 'Check your connection and try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const deleteProject = useDeleteWithUndo<Project>(WORK_KEY, { remove: (p) => deleteWorkProject(p.id), restore: restoreProject, deleted: 'Project deleted' });

  const statusFilters: { key: StatusFilter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: stats.count },
    { key: 'active', label: 'Active', count: stats.active },
    { key: 'delivered', label: 'Delivered', count: stats.delivered },
    { key: 'on_hold', label: 'On hold', count: stats.onHold },
  ];

  // Nothing logged yet this month reads "—", not a flat 0 that looks like a result.
  const noHoursYet = stats.hoursThisMonth === 0;
  const hoursNote = noHoursYet
    ? (stats.hoursPrevMonth > 0 ? `None logged yet · ${stats.hoursPrevMonth} last month` : 'None logged yet')
    : stats.hoursPrevMonth > 0
      ? `${stats.hoursThisMonth >= stats.hoursPrevMonth ? 'Up' : 'Down'} from ${stats.hoursPrevMonth} last month`
      : 'Hours logged on this month’s projects';

  const logEmpty = !loading && !isError && stats.count === 0 && activeTab === 'projects';
  const since = months.length > 0 ? formatMonth(months[months.length - 1]) : null;

  const menuFor = (p: Project): MenuAction[] => {
    const href = withScheme(p.link);
    return [
      { label: 'Edit', icon: Pencil, onSelect: () => openEdit(p) },
      ...(href ? [{ label: 'Open link', icon: ExternalLink, onSelect: () => window.open(href, '_blank', 'noopener,noreferrer') }] : []),
      { label: 'Delete', icon: Trash2, onSelect: () => void deleteProject(p), destructive: true },
    ];
  };

  return (
    <PageShell
      title="Work"
      icon={Briefcase}
      maxWidth="5xl"
      subtitle={stats.count > 0 ? `${stats.count} ${stats.count === 1 ? 'project' : 'projects'}${since ? ` since ${since}` : ''}` : undefined}
      hideSearch
      // With no projects the empty state carries the one Add.
      actions={logEmpty || isError ? undefined : <Button onClick={openAdd}><Plus className="h-4 w-4" aria-hidden />New project</Button>}
      mobileActions={logEmpty || isError ? undefined : (
        <Button size="icon" onClick={openAdd} aria-label="New project"><Plus className="h-5 w-5" aria-hidden /></Button>
      )}
    >
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="mb-6">
          <TabsTrigger value="projects">Projects</TabsTrigger>
          {/* Where this route is heading: see docs/BACKLOG.md. */}
          <TabsTrigger value="people" disabled className="gap-2">
            <Users className="h-4 w-4" aria-hidden />
            People
            <span className="text-caption">(later)</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="projects" className="space-y-6">
          {stats.count > 0 && (
            <div className="grid grid-cols-2 gap-3">
              <StatTile
                label="People helped"
                value={stats.people}
                hint={stats.teams > 0 ? `Across ${stats.teams} ${stats.teams === 1 ? 'team' : 'teams'}` : 'Everyone you logged'}
              />
              <StatTile
                label={`Hours in ${formatMonth(currentMonth()).split(' ')[0]}`}
                value={noHoursYet ? '—' : stats.hoursThisMonth}
                hint={hoursNote}
              />
            </div>
          )}

          {stats.count > 0 && (
            <ListToolbar<SortKey>
              search={search}
              onSearch={setSearch}
              searchLabel="Search projects and people"
              pillsLabel="Filter by status"
              pills={statusFilters.map((f) => (
                <Pill key={f.key} active={status === f.key} onClick={() => setStatus(f.key)} count={f.count}>{f.label}</Pill>
              ))}
              trailing={(
                <Select value={month} onValueChange={setMonth}>
                  <SelectTrigger className="min-w-0 flex-1 sm:w-40 sm:flex-none" aria-label="Month"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All months</SelectItem>
                    {months.map((m) => <SelectItem key={m} value={m}>{formatMonth(m)}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              sort={{ value: sort, onChange: setSort, options: SORT_OPTIONS }}
            />
          )}

          {loading ? (
            <ListSkeleton variant="rows" />
          ) : missingTable ? (
            <SetupNeeded what="Work" migration="23_work_projects.sql" onRetry={() => void refetch()} />
          ) : isError ? (
            <LoadError what="your work log" onRetry={() => void refetch()} />
          ) : stats.count === 0 ? (
            <EmptyState
              icon={Briefcase}
              title="No projects yet"
              description="Log what you built or fixed, and who you did it for."
              action={<Button onClick={openAdd}><Plus className="h-4 w-4" aria-hidden />New project</Button>}
            />
          ) : filtered.length === 0 ? (
            <NoMatches noun="projects" onClear={clearFilters} />
          ) : (
            <ListRows label="Projects">
              {filtered.map((p) => {
                const meta = STATUS_META[p.status as WorkStatus] ?? STATUS_META.active;
                return (
                  <ListRow
                    key={p.id}
                    onOpen={() => openEdit(p)}
                    title={p.name}
                    meta={(
                      <>
                        {helpedLine(p)}
                        {p.tags.length > 0 && (
                          <span className="ml-2 hidden gap-1 align-middle md:inline-flex">
                            {p.tags.slice(0, 3).map((t) => <TagBadge key={t.id} tag={t} size="sm" />)}
                          </span>
                        )}
                      </>
                    )}
                    aside={(
                      <>
                        <span className="flex items-center justify-end gap-2 text-caption text-muted-foreground">
                          <span className={cn('h-2 w-2 rounded-full', meta.dot)} aria-hidden />
                          {meta.label}
                        </span>
                        <span className="mt-1 block text-caption tabular-nums text-muted-foreground">
                          {formatMonth(p.month)}
                          <span className="hidden sm:inline"> · {formatDuration(p)}</span>
                        </span>
                      </>
                    )}
                    actions={<RowMenu name={p.name} actions={menuFor(p)} />}
                  />
                );
              })}
            </ListRows>
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-xl">
          <form onSubmit={save} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editing ? 'Edit project' : 'New project'}</DialogTitle>
              <DialogDescription>Something you built or fixed, and who it was for.</DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              <Label htmlFor="wp-name">Project name</Label>
              <Input
                id="wp-name" autoFocus={!editing} placeholder="Field-report automation for Veeva exports"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <span id="wp-helped" className="text-label">Helped</span>
              <div role="group" aria-labelledby="wp-helped">
                <PeopleInput
                  value={form.helped}
                  onChange={(helped) => { setForm((f) => ({ ...f, helped })); if (helped.length > 0) setPeopleError(null); }}
                  suggestions={people}
                />
              </div>
              {peopleError ? (
                <p className="text-caption text-destructive">{peopleError}</p>
              ) : (
                <p className="text-caption text-muted-foreground">Type a name and press Enter. Past names autocomplete.</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="wp-desc">What you did <span className="text-muted-foreground">(optional)</span></Label>
              <Textarea
                id="wp-desc" rows={3} placeholder="The problem, and what you delivered"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {/* DatePicker takes no id, so the group carries the "Month" name to its button. */}
              <div className="space-y-2" role="group" aria-labelledby="wp-month">
                <Label id="wp-month">Month</Label>
                <DatePicker
                  mode="month" showClear={false} className="w-full"
                  date={/^\d{4}-\d{2}$/.test(form.month) ? parseYMD(`${form.month}-01`) : undefined}
                  setDate={(d) => setForm((f) => ({ ...f, month: d ? dateToYMD(d).slice(0, 7) : '' }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="wp-dur">Duration <span className="text-muted-foreground">(optional)</span></Label>
                <div className="flex gap-2">
                  <Input
                    id="wp-dur" inputMode="numeric" placeholder="3" className="w-20 tabular-nums"
                    value={form.duration_value}
                    onChange={(e) => setForm((f) => ({ ...f, duration_value: e.target.value }))}
                  />
                  <Select
                    value={form.duration_unit}
                    onValueChange={(v) => setForm((f) => ({ ...f, duration_unit: v as DurationUnit }))}
                  >
                    <SelectTrigger className="flex-1" aria-label="Duration unit"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {DURATION_UNITS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="wp-team">Team or department <span className="text-muted-foreground">(optional)</span></Label>
                <Input
                  id="wp-team" list="wp-teams" placeholder="Field Ops"
                  value={form.team}
                  onChange={(e) => setForm((f) => ({ ...f, team: e.target.value }))}
                />
                <datalist id="wp-teams">
                  {teams.map((t) => <option key={t} value={t} />)}
                </datalist>
              </div>
              <div className="space-y-2">
                <Label htmlFor="wp-hours">Hours <span className="text-muted-foreground">(optional)</span></Label>
                <Input
                  id="wp-hours" inputMode="decimal" placeholder="26" className="tabular-nums"
                  value={form.hours}
                  onChange={(e) => setForm((f) => ({ ...f, hours: e.target.value }))}
                />
              </div>
            </div>

            <div className="space-y-2">
              <span id="wp-status" className="text-label">Status</span>
              <Segmented<WorkStatus>
                aria-labelledby="wp-status"
                value={form.status}
                onChange={(v) => setForm((f) => ({ ...f, status: v }))}
                options={STATUS_ORDER.map((s) => ({ value: s, label: STATUS_META[s].label }))}
                className="flex w-full sm:w-auto"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="wp-link">Link <span className="text-muted-foreground">(optional)</span></Label>
              <Input
                id="wp-link" inputMode="url" placeholder="The deck, repo or ticket"
                value={form.link}
                onChange={(e) => setForm((f) => ({ ...f, link: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <span id="wp-tags" className="text-label">Tags <span className="text-muted-foreground">(optional)</span></span>
              <div role="group" aria-labelledby="wp-tags">
                <CompactTagSelector selectedTags={formTags} availableTags={allTags} onChange={setFormTags} />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || !canSubmit(form)}>
                {saving ? 'Saving…' : editing ? 'Save' : 'Add project'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

    </PageShell>
  );
};

export default Work;
