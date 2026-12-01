// "Where are you?": type the chapter, or the season and episode (on a show with
// a watch order, pick the part and type the episode). Opened by tapping the
// position on a poster or the counter in the title sheet, and right after Add.
// Saving goes through the one writer (the caller's onSave), which shows Undo.
import { useId, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ProgressPosition } from '@/lib/media-progress';
import { parsePosition, positionFormOf, samePosition, type PositionMode } from './position-edit';

export interface EditorPart { key: string; label: string; season: number; episodes: number | null }

interface PositionEditorProps {
  title: string;
  mode: PositionMode;
  at: Partial<Record<keyof ProgressPosition, number | null>>;
  /** A show with a watch order: its seasons; he picks one instead of typing the season. */
  parts?: EditorPart[];
  /** The part he's on now (preselected). */
  partKey?: string | null;
  /** Right after Add: "Skip" instead of "Cancel". */
  afterAdd?: boolean;
  onSave: (patch: Partial<ProgressPosition>, part: EditorPart | null) => void;
  onClose: () => void;
}

export function PositionEditor({ title, mode, at, parts, partKey, afterAdd, onSave, onClose }: PositionEditorProps) {
  const ids = useId();
  const [form, setForm] = useState(() => positionFormOf(mode, at));
  const seasonParts = parts?.length ? parts : null;
  const [part, setPart] = useState<string>(() => partKey && seasonParts?.some((p) => p.key === partKey) ? partKey
    : seasonParts?.find((p) => p.season === (at.current_season ?? 1))?.key ?? seasonParts?.[0]?.key ?? '');
  const [error, setError] = useState<string | null>(null);
  const chosen = seasonParts?.find((p) => p.key === part) ?? null;

  const save = () => {
    const r = parsePosition(chosen ? { ...form, season: String(chosen.season) } : form);
    if (r.ok === false) { setError(r.error); return; }
    if (!samePosition(at, r.patch) || (chosen && chosen.key !== partKey)) onSave(r.patch, chosen);
    onClose();
  };
  const field = 'h-12 rounded-xl border-primary/60 text-base tabular-nums';

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogTitle className="pr-12 text-xl font-bold text-foreground">{afterAdd ? 'Where are you?' : 'Where you are'}</DialogTitle>
        <DialogDescription className="truncate text-sm text-muted-foreground">{title}</DialogDescription>
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
          {mode === 'chapter' ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-ch`} className="text-xs font-semibold text-muted-foreground">Chapter</Label>
              <Input id={`${ids}-ch`} inputMode="decimal" autoFocus value={form.chapter} placeholder="0"
                onChange={(e) => { setForm({ ...form, chapter: e.target.value }); setError(null); }} className={field} aria-invalid={!!error} />
            </div>
          ) : (
            <div className="flex gap-3">
              {seasonParts ? (
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Label htmlFor={`${ids}-part`} className="text-xs font-semibold text-muted-foreground">Part</Label>
                  <Select value={part} onValueChange={(v) => { setPart(v); setError(null); }}>
                    <SelectTrigger id={`${ids}-part`} className="h-12 rounded-xl border-primary/60 text-base"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {seasonParts.map((p) => <SelectItem key={p.key} value={p.key}>{p.label}{p.episodes ? ` · ${p.episodes} ep` : ''}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="flex w-24 flex-col gap-1.5">
                  <Label htmlFor={`${ids}-s`} className="text-xs font-semibold text-muted-foreground">Season</Label>
                  <Input id={`${ids}-s`} inputMode="numeric" value={form.season}
                    onChange={(e) => { setForm({ ...form, season: e.target.value }); setError(null); }} className={field} aria-invalid={!!error} />
                </div>
              )}
              <div className="flex w-28 flex-col gap-1.5">
                <Label htmlFor={`${ids}-e`} className="text-xs font-semibold text-muted-foreground">Episode</Label>
                <Input id={`${ids}-e`} inputMode="numeric" autoFocus value={form.episode} placeholder="0"
                  onChange={(e) => { setForm({ ...form, episode: e.target.value }); setError(null); }} className={field} aria-invalid={!!error} />
              </div>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-12 flex-1" onClick={onClose}>{afterAdd ? 'Skip' : 'Cancel'}</Button>
            <Button type="submit" className="h-12 flex-1">Save</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
