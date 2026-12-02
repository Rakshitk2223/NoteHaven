// "Edit details…" (title sheet ⋯): rename, rating, platform, resume link, tags.
// Only the fields that changed are written, guarded on what he saw
// (lib/media-details-write); Undo puts them and the tags back. Unsaved edits
// hold the app's self-update. Progress, status, category and cover are not here:
// each keeps its own writer on the title sheet.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { CompactTagSelector } from '@/components/CompactTagSelector';
import { holdReload } from '@/lib/app-update';
import { createTag, fetchMediaTags, fetchUserTags, setMediaTags, type Tag } from '@/lib/tags';
import { detailsDirty, detailsFormOf, detailsPatch, tagsChanged, PLATFORM_MAX, type DetailsForm, type DetailsRow } from '@/lib/media-details';
import { saveDetails } from '@/lib/media-details-write';
import { PLATFORM_SUGGESTIONS, type MediaItem } from '@/components/media/types';
import { WALL_KEY } from '@/hooks/media/useWallLibrary';
import { keepOpenOnToast } from './keep-open';

const HOLD = 'media-edit-details';

export function EditDetailsSheet({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const row: DetailsRow = useMemo(() => ({
    title: item.title, rating: item.rating ?? null, platform: item.platform ?? null, resume_url: item.resume_url ?? null,
  }), [item.title, item.rating, item.platform, item.resume_url]);
  const [form, setForm] = useState<DetailsForm>(() => detailsFormOf(row));
  const [error, setError] = useState<{ field: keyof DetailsForm; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const mine = useQuery({ queryKey: ['mediaTags', item.id], queryFn: () => fetchMediaTags(item.id), staleTime: 0 });
  const all = useQuery({ queryKey: ['userTags'], queryFn: fetchUserTags, staleTime: 60_000 });
  const [tags, setTags] = useState<Tag[] | null>(null);
  useEffect(() => { if (mine.data && tags === null) setTags(mine.data); }, [mine.data, tags]);

  const beforeIds = (mine.data ?? []).map((t) => t.id);
  const tagsDirty = tags !== null && tagsChanged(beforeIds, tags.map((t) => t.id));
  const dirty = detailsDirty(row, form) || tagsDirty;
  useEffect(() => { holdReload(HOLD, dirty); return () => holdReload(HOLD, false); }, [dirty]);

  const set = (k: keyof DetailsForm, v: string) => { setForm((f) => ({ ...f, [k]: v })); if (error?.field === k) setError(null); };
  const refresh = () => { for (const k of [WALL_KEY[0], 'mediaTags', 'dashboardMediaDoor']) void qc.invalidateQueries({ queryKey: [k] }); };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const check = detailsPatch(row, form);
    if (check.ok === false) { setError({ field: check.field, message: check.message }); return; }
    setSaving(true);
    try {
      const res = await saveDetails(item.id, row, check.patch);
      if (res.ok === false) {
        refresh();
        toast(res.reason === 'changed'
          ? { title: 'Not saved: it changed since you opened it', description: 'Open it again to see the latest.', variant: 'destructive' }
          : { title: 'Couldn’t save the details', description: navigator.onLine === false ? 'You’re offline. Try again when you’re back.' : 'Nothing changed. Try again.', variant: 'destructive' });
        return;
      }
      let tagUndo: (() => Promise<void>) | null = null;
      if (tagsDirty && tags) {
        const saved: Tag[] = [];
        for (const t of tags) saved.push(t.id < 0 ? await createTag(t.name, t.color) : t);
        await setMediaTags(item.id, saved.map((t) => t.id));
        tagUndo = () => setMediaTags(item.id, beforeIds);
      }
      holdReload(HOLD, false);
      refresh();
      onClose();
      toast({
        title: 'Details saved', description: (check.patch.title ?? item.title),
        action: <ToastAction altText="Undo" onClick={() => {
          void Promise.all([res.undo(), tagUndo?.().then(() => true, () => false) ?? true]).then(([a, b]) => {
            refresh();
            if (!a || !b) toast({ title: 'Couldn’t undo all of it', description: 'Something changed since.', variant: 'destructive' });
          });
        }}>Undo</ToastAction>,
      });
    } catch (err) {
      toast({ title: 'Couldn’t save the details', description: err instanceof Error ? err.message : 'Try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const err = (k: keyof DetailsForm) => (error?.field === k ? error.message : null);

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent {...keepOpenOnToast} className="sm:max-w-lg">
        <DialogTitle className="pr-12 text-xl font-bold text-foreground">Edit details</DialogTitle>
        <DialogDescription>Name, rating, where you read or watch it, and tags. Progress and status stay on the title.</DialogDescription>
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="ed-title">Title</Label>
            <Input id="ed-title" value={form.title} onChange={(e) => set('title', e.target.value)} autoComplete="off"
              aria-invalid={!!err('title') || undefined} aria-describedby={err('title') ? 'ed-title-err' : undefined} className="h-11" />
            {err('title') && <p id="ed-title-err" className="text-xs text-destructive">{err('title')}</p>}
          </div>
          <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
            <div className="space-y-2">
              <Label htmlFor="ed-rating">Rating (1–10)</Label>
              <Input id="ed-rating" inputMode="numeric" value={form.rating} onChange={(e) => set('rating', e.target.value)} placeholder="None"
                aria-invalid={!!err('rating') || undefined} aria-describedby={err('rating') ? 'ed-rating-err' : undefined} className="h-11" />
              {err('rating') && <p id="ed-rating-err" className="text-xs text-destructive">{err('rating')}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="ed-platform">Platform</Label>
              <Input id="ed-platform" list="ed-platform-suggestions" value={form.platform} onChange={(e) => set('platform', e.target.value.slice(0, PLATFORM_MAX))}
                placeholder="Where you read or watch it" autoComplete="off" className="h-11" />
              <datalist id="ed-platform-suggestions">{PLATFORM_SUGGESTIONS.map((p) => <option key={p} value={p} />)}</datalist>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ed-resume">Resume link</Label>
            <Input id="ed-resume" type="url" inputMode="url" value={form.resume_url} onChange={(e) => set('resume_url', e.target.value)} placeholder="https://…"
              autoComplete="off" aria-invalid={!!err('resume_url') || undefined} aria-describedby={err('resume_url') ? 'ed-resume-err' : undefined} className="h-11" />
            {err('resume_url') && <p id="ed-resume-err" className="text-xs text-destructive">{err('resume_url')}</p>}
          </div>
          <div className="space-y-2">
            <Label>Tags</Label>
            {tags === null
              ? <div className="loading-shimmer h-10 rounded-lg" aria-label="Loading tags" />
              : <CompactTagSelector selectedTags={tags} availableTags={all.data ?? []} onChange={setTags} maxTags={5} />}
          </div>
          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" className="h-12 flex-1" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="gradient" className="h-12 flex-1 text-base" disabled={saving || !dirty}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
