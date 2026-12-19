import { Folder, MoreHorizontal, Download, Pencil, FolderInput, Trash2, Loader2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { StaggerItem } from "@/components/ui/motion";
import type { VaultFolder } from "@/lib/vault";

interface VaultFolderCardProps {
  folder: VaultFolder;
  itemCount: number;
  view: "grid" | "list";
  zipping?: boolean;
  onOpen: () => void;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
  onDownloadZip: () => void;
}

export function VaultFolderCard({
  folder,
  itemCount,
  view,
  zipping,
  onOpen,
  onRename,
  onMove,
  onDelete,
  onDownloadZip,
}: VaultFolderCardProps) {
  // His own folder colour (stored per folder), used as a tint only.
  const tint = folder.color || "hsl(var(--primary))";
  const count = `${itemCount} ${itemCount === 1 ? "item" : "items"}`;

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="relative z-10 shrink-0 text-muted-foreground"
          aria-label={`More actions for ${folder.name}`}
        >
          {zipping ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onDownloadZip} disabled={zipping}>
          <Download className="h-4 w-4 mr-2" /> Download as ZIP
        </DropdownMenuItem>
        <DropdownMenuItem opensDialog onClick={onRename}>
          <Pencil className="h-4 w-4 mr-2" /> Rename or recolour
        </DropdownMenuItem>
        <DropdownMenuItem opensDialog onClick={onMove}>
          <FolderInput className="h-4 w-4 mr-2" /> Move to…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem opensDialog onClick={onDelete} className="text-destructive focus:text-destructive">
          <Trash2 className="h-4 w-4 mr-2" /> Delete folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // The whole card is one button (UI-RULES §10); ⋯ sits above it.
  const mainButton = (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open folder ${folder.name}, ${count}`}
      className="absolute inset-0 z-0 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    />
  );

  const icon = (
    <div
      className="pointer-events-none relative flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md"
      style={{ backgroundColor: `color-mix(in srgb, ${tint} 14%, transparent)`, color: tint }}
    >
      <Folder className="h-4 w-4" />
    </div>
  );

  const text = (
    <div className="pointer-events-none relative min-w-0 flex-1">
      <p className="truncate text-sm font-medium text-foreground">{folder.name}</p>
      <p className="text-xs tabular-nums text-muted-foreground">{count}</p>
    </div>
  );

  if (view === "list") {
    return (
      <div className="zen-card flex min-h-[52px] items-center gap-3 px-3 py-1.5">
        {mainButton}
        {icon}
        {text}
        {menu}
      </div>
    );
  }

  // A folder is a compact row-tile in the grid too: it has no picture to show.
  return (
    <StaggerItem>
      <div className="zen-card flex h-full items-center gap-3 py-2 pl-3 pr-1">
        {mainButton}
        {icon}
        {text}
        {menu}
      </div>
    </StaggerItem>
  );
}
