// Media ⋯ → Library tools (pick A, rules #10): the once-in-a-while jobs in one sheet,
// so the ⋯ menu stays at four rows. Only rows that apply are listed: never a disabled
// row, never a dead end. Each row closes this sheet and opens its own tool.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, ChevronRight, Database, ImageDown, ImageOff, ImagePlus, Link2, Loader2, MoveRight, ShieldCheck, Undo2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

export interface LibraryToolsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  unlinked: number;
  linking: { done: number; total: number } | true | null;
  queue: number;
  autoMatched: number;
  suspects: number | null;
  wrongCovers: number | null;
  /** The last bulk change he can undo (any kind), with its row count. */
  undo: { label: string } | null;
  onStartLinking: () => void;
  onPauseLinking: () => void;
  onQueue: () => void;
  onAutoMatched: () => void;
  onCheckLinks: () => void;
  onWrongCovers: () => void;
  onMoveCovers: () => void;
  onRestoreCovers: () => void;
  onCategoryMoves: () => void;
  onStats: () => void;
  onUndo: () => void;
}

const rowClass = 'flex min-h-[48px] w-full items-center gap-3 rounded-sm px-3 text-left text-sm font-medium text-foreground hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function Row({ icon, children, onClick }: { icon: ReactNode; children: ReactNode; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className={rowClass}>
        <span aria-hidden="true" className="text-muted-foreground">{icon}</span>
        <span className="min-w-0 flex-1">{children}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="px-3 text-caption text-muted-foreground">{title}</h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

const n = (x: number) => x.toLocaleString();

export function LibraryTools(p: LibraryToolsProps) {
  // Every row closes the sheet first, then opens its tool (never a dialog stacked on a dialog).
  const go = (f: () => void) => () => { p.onOpenChange(false); f(); };
  const ico = 'h-4 w-4';
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle className="pr-12 text-h2 text-foreground">Library tools</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">Links, covers and clean-up for the whole library.</DialogDescription>
        <div className="flex max-h-[65dvh] flex-col gap-4 overflow-y-auto">
          <Group title="Links">
            {p.linking ? (
              <Row icon={<Loader2 className={`${ico} animate-spin`} />} onClick={go(p.onPauseLinking)}>
                Linking{p.linking !== true ? ` ${n(p.linking.done)}/${n(p.linking.total)}` : ''} · Pause
              </Row>
            ) : p.unlinked > 0 && (
              <Row icon={<Link2 className={ico} />} onClick={go(p.onStartLinking)}>Link {n(p.unlinked)} unlinked title{p.unlinked === 1 ? '' : 's'}</Row>
            )}
            {p.queue > 0 && <Row icon={<Link2 className={ico} />} onClick={go(p.onQueue)}>Needs a pick · {n(p.queue)}</Row>}
            {p.autoMatched > 0 && <Row icon={<Link2 className={ico} />} onClick={go(p.onAutoMatched)}>Matched for you · {n(p.autoMatched)}</Row>}
            <Row icon={<ShieldCheck className={ico} />} onClick={go(p.onCheckLinks)}>Check my links{p.suspects ? ` · ${n(p.suspects)} to look at` : ''}</Row>
          </Group>
          <Group title="Covers">
            <Row icon={<ImageOff className={ico} />} onClick={go(p.onWrongCovers)}>Wrong covers{p.wrongCovers != null ? ` · ${n(p.wrongCovers)}` : ''}</Row>
            <Row icon={<ImageDown className={ico} />} onClick={go(p.onMoveCovers)}>Move covers to my storage</Row>
            <Row icon={<ImagePlus className={ico} />} onClick={go(p.onRestoreCovers)}>Restore my old covers</Row>
          </Group>
          <Group title="Library">
            <Row icon={<MoveRight className={ico} />} onClick={go(p.onCategoryMoves)}>Suggested category moves</Row>
            <Row icon={<BarChart3 className={ico} />} onClick={go(p.onStats)}>Library stats</Row>
            {p.undo && <Row icon={<Undo2 className={ico} />} onClick={go(p.onUndo)}>{p.undo.label}</Row>}
            <li>
              <Link to="/settings?section=data" onClick={() => p.onOpenChange(false)} className={rowClass}>
                <Database className={`${ico} text-muted-foreground`} aria-hidden="true" />
                <span className="min-w-0 flex-1">Back up everything <span className="text-muted-foreground">· Settings → Data</span></span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          </Group>
        </div>
      </DialogContent>
    </Dialog>
  );
}
