import { useEffect, useRef, useState } from "react";
import {
  File as FileIcon,
  FileText,
  FileArchive,
  Image as ImageIcon,
  MoreHorizontal,
  Download,
  Pencil,
  FolderInput,
  Star,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { StaggerItem } from "@/components/ui/motion";
import { cn } from "@/lib/utils";
import {
  cachedPreviewUrl,
  getPreviewUrl,
  getExtension,
  isImage,
  isPdf,
  formatBytes,
  type VaultFile,
} from "@/lib/vault";

interface VaultFileCardProps {
  file: VaultFile;
  view: "grid" | "list";
  /** Ticked for a bulk action. */
  selected?: boolean;
  /** Open in the preview pane. */
  active?: boolean;
  /** Something is ticked: show every checkbox, and a tap ticks instead of opening. */
  selectionActive?: boolean;
  onToggleSelect: () => void;
  onOpen: () => void;
  onDownload: () => void;
  onRename: () => void;
  onMove: () => void;
  onToggleStar: () => void;
  onDelete: () => void;
}

function pickFileIcon(file: VaultFile) {
  if (isImage(file)) return ImageIcon;
  if (isPdf(file)) return FileText;
  if (["zip", "rar", "7z", "tar", "gz"].includes(getExtension(file.name))) return FileArchive;
  if (["txt", "md", "csv", "json", "log", "doc", "docx"].includes(getExtension(file.name))) return FileText;
  return FileIcon;
}

/**
 * An image's picture, fetched only when the card comes near the screen: its
 * signed URL is minted then (batched with its neighbours in lib/vault) and kept
 * for the session, so a repeat visit paints at once.
 */
function useLazyImageUrl(file: VaultFile) {
  const ref = useRef<HTMLDivElement>(null);
  const image = isImage(file);
  const [url, setUrl] = useState<string | null>(() => (image ? cachedPreviewUrl(file.storage_path) : null));

  useEffect(() => {
    if (!image || url) return;
    const el = ref.current;
    if (!el) return;
    let active = true;
    const load = () =>
      getPreviewUrl(file.storage_path)
        .then((u) => active && setUrl(u))
        .catch(() => {});
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => {
        active = false;
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          load();
        }
      },
      { rootMargin: "300px 0px" },
    );
    io.observe(el);
    return () => {
      active = false;
      io.disconnect();
    };
  }, [file.storage_path, image, url]);

  return { ref, url };
}

export function VaultFileCard({
  file,
  view,
  selected = false,
  active = false,
  selectionActive = false,
  onToggleSelect,
  onOpen,
  onDownload,
  onRename,
  onMove,
  onToggleStar,
  onDelete,
}: VaultFileCardProps) {
  const { ref, url } = useLazyImageUrl(file);
  const Icon = pickFileIcon(file);
  const size = formatBytes(file.size_bytes);

  // A tap opens the file, or ticks it once a selection has started.
  const onMain = selectionActive ? onToggleSelect : onOpen;
  const mainLabel = selectionActive ? `${selected ? "Untick" : "Tick"} ${file.name}` : `Open ${file.name}`;

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="relative z-10 shrink-0 text-muted-foreground"
          aria-label={`More actions for ${file.name}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onDownload}>
          <Download className="h-4 w-4 mr-2" /> Download
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onToggleStar}>
          <Star className={cn("h-4 w-4 mr-2", file.is_starred && "fill-current text-warning")} />
          {file.is_starred ? "Remove star" : "Star"}
        </DropdownMenuItem>
        <DropdownMenuItem opensDialog onClick={onRename}>
          <Pencil className="h-4 w-4 mr-2" /> Rename
        </DropdownMenuItem>
        <DropdownMenuItem opensDialog onClick={onMove}>
          <FolderInput className="h-4 w-4 mr-2" /> Move to…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onDelete} className="text-destructive focus:text-destructive">
          <Trash2 className="h-4 w-4 mr-2" /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // Hover-only on a mouse; always shown on touch and once anything is ticked.
  // The label is the 44 px touch target around the 20 px box.
  const checkbox = (extra?: string) => (
    <label
      className={cn(
        "relative z-10 flex h-[32px] w-[32px] flex-shrink-0 cursor-pointer items-center justify-center rounded-md transition-opacity touch:h-[44px] touch:w-[44px]",
        selected || selectionActive
          ? "opacity-100"
          : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100",
        extra,
      )}
    >
      <Checkbox
        checked={selected}
        onCheckedChange={() => onToggleSelect()}
        aria-label={`Select ${file.name}`}
        // Quiet until ticked: on touch it shows on every card, and five accent rings read as five alerts.
        className="h-[20px] w-[20px] border-muted-foreground/70 bg-background/80 data-[state=checked]:border-primary"
      />
    </label>
  );

  const name = (
    <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-foreground">
      {file.is_starred && <Star className="h-3.5 w-3.5 flex-shrink-0 fill-current text-warning" aria-label="Starred" />}
      <span className="truncate">{file.name}</span>
    </span>
  );

  // The whole card is one button (UI-RULES §10); the checkbox and ⋯ sit above it.
  const mainButton = (
    <button
      type="button"
      onClick={onMain}
      aria-label={mainLabel}
      aria-pressed={selectionActive ? selected : undefined}
      className="absolute inset-0 z-0 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    />
  );

  const tone = selected || active ? "bg-primary/10 border-primary/40" : "";

  if (view === "list") {
    return (
      <div className={cn("group zen-card flex min-h-[52px] items-center gap-3 px-3 py-1.5", tone)}>
        {mainButton}
        {checkbox("-ml-1.5")}
        <div
          ref={ref}
          className="pointer-events-none relative flex h-9 w-9 flex-shrink-0 items-center justify-center overflow-hidden rounded-md bg-secondary"
        >
          {url ? (
            <img src={url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
          ) : (
            <Icon className="h-4 w-4 text-muted-foreground" />
          )}
        </div>
        <div className="pointer-events-none relative min-w-0 flex-1">{name}</div>
        <span className="pointer-events-none relative hidden flex-shrink-0 text-xs tabular-nums text-muted-foreground sm:inline">
          {size}
        </span>
        {menu}
      </div>
    );
  }

  return (
    <StaggerItem>
      <div className={cn("group zen-card flex h-full flex-col overflow-hidden", tone)}>
        {mainButton}
        <div
          ref={ref}
          className="pointer-events-none relative flex aspect-[4/3] items-center justify-center overflow-hidden bg-secondary"
        >
          {url ? (
            <img src={url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
          ) : (
            <Icon className="h-8 w-8 text-muted-foreground" />
          )}
        </div>
        {checkbox("absolute left-1 top-1")}
        <div className="flex items-center gap-1 py-1.5 pl-3 pr-1">
          <div className="pointer-events-none relative min-w-0 flex-1">
            {name}
            <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{size}</p>
          </div>
          {menu}
        </div>
      </div>
    </StaggerItem>
  );
}
