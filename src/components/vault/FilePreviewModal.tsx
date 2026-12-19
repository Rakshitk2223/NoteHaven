import { useEffect, useState } from "react";
import { format } from "date-fns";
import {
  Download,
  Star,
  Trash2,
  Loader2,
  FileQuestion,
  MoreHorizontal,
  Pencil,
  FolderInput,
  X,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import {
  cachedPreviewUrl,
  getPreviewUrl,
  getExtension,
  isImage,
  isPdf,
  isText,
  formatBytes,
  type VaultFile,
} from "@/lib/vault";
import { cn } from "@/lib/utils";

interface FilePreviewProps {
  file: VaultFile | null;
  /** Where it lives, for the details ("Vault" at the top level). */
  folderName?: string;
  onClose: () => void;
  onDownload: (file: VaultFile) => void;
  onToggleStar: (file: VaultFile) => void;
  onRename: (file: VaultFile) => void;
  onMove: (file: VaultFile) => void;
  onDelete: (file: VaultFile) => void;
}

type Kind = "image" | "pdf" | "text" | "other";
const kindOf = (file: VaultFile): Kind =>
  isImage(file) ? "image" : isPdf(file) ? "pdf" : isText(file) ? "text" : "other";

/** Loads what the preview shows: a signed URL, and the text for text files. */
function usePreview(file: VaultFile | null) {
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return;
    let active = true;
    const cached = cachedPreviewUrl(file.storage_path);
    setUrl(cached);
    setText(null);
    setError(null);
    setLoading(!cached || isText(file));

    getPreviewUrl(file.storage_path)
      .then(async (u) => {
        if (!active) return;
        setUrl(u);
        if (isText(file)) {
          try {
            const resp = await fetch(u);
            const body = await resp.text();
            if (active) setText(body.slice(0, 200_000)); // guard huge text files
          } catch {
            /* falls back to the download hint */
          }
        }
      })
      .catch(() => active && setError("Couldn't load a preview of this file. Download it to open it."))
      .finally(() => active && setLoading(false));

    return () => {
      active = false;
    };
  }, [file?.id, file?.storage_path]); // eslint-disable-line react-hooks/exhaustive-deps

  return { url, text, loading, error };
}

function PreviewSurface({ file, tall }: { file: VaultFile; tall: boolean }) {
  const { url, text, loading, error } = usePreview(file);
  const kind = kindOf(file);
  const h = tall ? "h-[60vh]" : "h-[min(52vh,30rem)]";

  return (
    <div className="flex min-h-[12rem] items-center justify-center overflow-hidden rounded-md border border-border bg-secondary/40">
      {loading && !url ? (
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading preview" />
      ) : error ? (
        <p className="p-8 text-center text-sm text-muted-foreground">{error}</p>
      ) : kind === "image" && url ? (
        <img src={url} alt={file.name} decoding="async" className={cn("w-full object-contain", tall ? "max-h-[60vh]" : "max-h-[min(52vh,30rem)]")} />
      ) : kind === "pdf" && url ? (
        <iframe src={url} title={file.name} className={cn("w-full bg-background", h)} />
      ) : kind === "text" && text !== null ? (
        <pre className={cn("w-full overflow-auto whitespace-pre-wrap p-4 font-mono text-xs text-foreground", tall ? "max-h-[60vh]" : "max-h-[min(52vh,30rem)]")}>
          {text}
        </pre>
      ) : kind === "text" && loading ? (
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading preview" />
      ) : (
        <div className="flex flex-col items-center gap-3 p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-muted-foreground">
            <FileQuestion className="h-6 w-6" />
          </div>
          <p className="text-sm text-muted-foreground">This file type can't be shown here. Download it to open it.</p>
        </div>
      )}
    </div>
  );
}

function Details({ file, folderName }: { file: VaultFile; folderName?: string }) {
  const ext = getExtension(file.name).toUpperCase();
  const rows: [string, string][] = [
    ["Size", formatBytes(file.size_bytes)],
    ["Type", ext || file.mime_type || "File"],
  ];
  if (file.created_at) rows.push(["Added", format(new Date(file.created_at), "d MMM yyyy")]);
  if (folderName) rows.push(["Folder", folderName]);
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 truncate text-right tabular-nums text-foreground">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function MoreMenu({ file, onRename, onMove, onDelete }: Pick<FilePreviewProps, "onRename" | "onMove" | "onDelete"> & { file: VaultFile }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={`More actions for ${file.name}`}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem opensDialog onClick={() => onRename(file)}>
          <Pencil className="h-4 w-4 mr-2" /> Rename
        </DropdownMenuItem>
        <DropdownMenuItem opensDialog onClick={() => onMove(file)}>
          <FolderInput className="h-4 w-4 mr-2" /> Move to…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onDelete(file)} className="text-destructive focus:text-destructive">
          <Trash2 className="h-4 w-4 mr-2" /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StarButton({ file, onToggleStar }: { file: VaultFile; onToggleStar: (f: VaultFile) => void }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => onToggleStar(file)}
      aria-pressed={!!file.is_starred}
      className={cn(file.is_starred && "text-warning hover:text-warning")}
    >
      <Star className={cn("h-4 w-4 mr-1.5", file.is_starred && "fill-current")} />
      {file.is_starred ? "Starred" : "Star"}
    </Button>
  );
}

/**
 * The open file beside the list, from the iPad up (L2 inspector). It stays in
 * view while the list scrolls, and swaps in place when another file is opened.
 */
export function FilePreviewPane(props: FilePreviewProps) {
  const { file, folderName, onClose, onDownload, onToggleStar } = props;
  if (!file) return null;
  return (
    <aside
      aria-label={`Preview of ${file.name}`}
      className="sticky top-[calc(3.5rem+env(safe-area-inset-top)+1rem)] flex max-h-[calc(100dvh-3.5rem-env(safe-area-inset-top)-2rem)] flex-col gap-4 overflow-y-auto rounded-md border border-border bg-card p-4 lg:top-6 lg:max-h-[calc(100dvh-3rem)]"
    >
      <div className="flex items-start gap-1">
        <h2 className="min-w-0 flex-1 break-words pt-1.5 text-h2 text-foreground">{file.name}</h2>
        <MoreMenu file={file} onRename={props.onRename} onMove={props.onMove} onDelete={props.onDelete} />
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={onClose} aria-label="Close preview">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <PreviewSurface key={file.id} file={file} tall={false} />
      <Details file={file} folderName={folderName} />
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-3">
        <StarButton file={file} onToggleStar={onToggleStar} />
        <Button variant="outline" size="sm" onClick={() => onDownload(file)}>
          <Download className="h-4 w-4 mr-1.5" /> Download
        </Button>
      </div>
    </aside>
  );
}

/** The same preview on a phone, as a dialog (a bottom sheet there). */
export function FilePreviewModal(props: FilePreviewProps) {
  const { file, folderName, onClose, onDownload, onToggleStar } = props;
  return (
    <Dialog open={!!file} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        {file && (
          <>
            <DialogHeader>
              <DialogTitle className="break-words">{file.name}</DialogTitle>
              <DialogDescription className="sr-only">Preview and details</DialogDescription>
            </DialogHeader>
            <PreviewSurface key={file.id} file={file} tall />
            <Details file={file} folderName={folderName} />
            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1">
                <StarButton file={file} onToggleStar={onToggleStar} />
                <MoreMenu file={file} onRename={props.onRename} onMove={props.onMove} onDelete={props.onDelete} />
              </div>
              <Button size="sm" onClick={() => onDownload(file)}>
                <Download className="h-4 w-4 mr-1.5" /> Download
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
