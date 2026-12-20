import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, Folder, Star } from "lucide-react";
import { getExtension, type VaultFile } from "@/lib/vault";
import { whyLabel, type QuickPick } from "@/lib/vault-quick";
import { pickFileIcon, useLazyImageUrl } from "@/components/vault/file-visual";

// Vault's top level on a phone (Figma "Vault · phone landing", pick B): a sideways strip of
// starred and recent files, then every folder folded into one row, so a file is on screen
// at 390 px without scrolling past thirteen folders.

function QuickTile({ pick, onOpen }: { pick: QuickPick<VaultFile>; onOpen: (f: VaultFile) => void }) {
  const { file, why } = pick;
  const { ref, url } = useLazyImageUrl<HTMLSpanElement>(file);
  const Icon = pickFileIcon(file);
  const ext = getExtension(file.name);
  return (
    <button
      type="button"
      onClick={() => onOpen(file)}
      aria-label={`Open ${file.name}`}
      className="block w-full rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span ref={ref} className="flex h-[80px] w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-md border border-border bg-card">
        {url ? (
          <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <>
            <Icon className="h-[22px] w-[22px] text-muted-foreground" aria-hidden />
            {ext && <span className="text-xs font-medium uppercase text-muted-foreground">{ext}</span>}
          </>
        )}
      </span>
      <span className="mt-1.5 block truncate text-sm font-medium text-foreground">{file.name}</span>
      <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
        {why.kind === "starred" && <Star className="h-[12px] w-[12px] shrink-0 fill-current text-warning" aria-hidden />}
        <span className="truncate">{whyLabel(why)}</span>
      </span>
    </button>
  );
}

export function VaultQuickStrip({ picks, onOpen }: { picks: QuickPick<VaultFile>[]; onOpen: (f: VaultFile) => void }) {
  return (
    <section aria-labelledby="vault-quick-h">
      <h2 id="vault-quick-h" className="mb-2 text-label text-muted-foreground">Starred & recent</h2>
      {/* Bleeds to the screen edges so the next tile peeks in: that's the "scrolls sideways" cue. */}
      <ul className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {picks.map((p) => (
          <li key={p.file.id} className="w-[112px] shrink-0 snap-start">
            <QuickTile pick={p} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function VaultFoldersFold({
  names,
  open,
  onToggle,
  children,
}: {
  /** Folder names in display order. */
  names: string[];
  open: boolean;
  onToggle: () => void;
  /** The folder rows, shown when open. */
  children: ReactNode;
}) {
  const n = names.length;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section aria-labelledby="vault-folders-h">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="vault-folder-list"
        className="flex min-h-[56px] w-full items-center gap-3 rounded-md border border-border bg-card px-3 text-left transition-colors duration-fast hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-sm bg-muted" aria-hidden>
          <Folder className="h-[18px] w-[18px] text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1">
          <span id="vault-folders-h" className="block text-sm font-medium text-foreground">Folders</span>
          <span className="block truncate text-xs text-muted-foreground">
            {open ? `${n} ${n === 1 ? "folder" : "folders"}` : `${n} · ${names.join(", ")}`}
          </span>
        </span>
        <Chevron className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <div id="vault-folder-list" className="mt-1.5 space-y-1.5">
          {children}
        </div>
      )}
    </section>
  );
}
