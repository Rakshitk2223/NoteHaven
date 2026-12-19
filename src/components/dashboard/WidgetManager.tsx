import { useState, useEffect } from 'react';
import { useAfterPaint } from '@/hooks/use-after-paint';
import {
  GripVertical,
  ChevronUp,
  ChevronDown,
  X,
  Plus,
  RotateCcw,
  Eye,
  EyeOff
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog';
import { Segmented } from '@/components/settings/primitives';
import { cn } from '@/lib/utils';
import { isWideSize } from '@/lib/dashboard-pack';
import {
  type DashboardWidget,
  type WidgetSize,
  widgetMetadata
} from '@/lib/dashboard';

interface WidgetManagerProps {
  isOpen: boolean;
  onClose: () => void;
  widgets: DashboardWidget[];
  onWidgetsChange: (widgets: DashboardWidget[]) => void;
  fillSpace: boolean;
  onToggleFillSpace: () => void;
  onReset: () => void;
}

const sizeOptions: { value: 'half' | 'full'; label: string }[] = [
  { value: 'half', label: 'Half' },
  { value: 'full', label: 'Full' }
];

export function WidgetManager({
  isOpen,
  onClose,
  widgets,
  onWidgetsChange,
  fillSpace,
  onToggleFillSpace,
  onReset
}: WidgetManagerProps) {
  const [localWidgets, setLocalWidgets] = useState<DashboardWidget[]>(widgets);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);

  // A fresh copy each time the dialog opens: the edits below used to mutate the
  // dashboard's own widget objects, so Cancel kept them.
  useEffect(() => {
    if (isOpen) setLocalWidgets(widgets.map((w) => ({ ...w })));
  }, [isOpen, widgets]);

  const activeWidgets = localWidgets.filter((w) => w.visible);
  const availableWidgets = localWidgets.filter((w) => !w.visible);

  const handleDragStart = (index: number) => {
    setDraggedIndex(index);
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;

    const newWidgets = [...localWidgets];
    const activeIndices = newWidgets
      .map((w, i) => ({ w, i }))
      .filter(({ w }) => w.visible)
      .map(({ i }) => i);

    const draggedActiveIndex = activeIndices.indexOf(
      newWidgets.findIndex((w) => w.id === newWidgets[draggedIndex].id)
    );
    const targetActiveIndex = activeIndices.indexOf(
      newWidgets.findIndex((w) => w.id === newWidgets[index].id)
    );

    if (draggedActiveIndex === -1 || targetActiveIndex === -1) return;

    const [removed] = activeIndices.splice(draggedActiveIndex, 1);
    activeIndices.splice(targetActiveIndex, 0, removed);

    const reorderedWidgets = newWidgets.map((w) => ({ ...w }));
    activeIndices.forEach((originalIndex, newPosition) => {
      reorderedWidgets[originalIndex].position = newPosition;
    });

    setLocalWidgets(
      reorderedWidgets.sort((a, b) => {
        if (a.visible !== b.visible) return a.visible ? -1 : 1;
        return a.position - b.position;
      })
    );
    setDraggedIndex(index);
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
  };

  // Move up / down: the keyboard and iPhone path (HTML drag works with neither).
  const moveWidget = (widgetId: string, delta: -1 | 1) => {
    const shown = localWidgets.filter((w) => w.visible).map((w) => ({ ...w }));
    const from = shown.findIndex((w) => w.id === widgetId);
    const to = from + delta;
    if (from === -1 || to < 0 || to >= shown.length) return;
    const [moved] = shown.splice(from, 1);
    shown.splice(to, 0, moved);
    shown.forEach((w, i) => { w.position = i; });
    setLocalWidgets([...shown, ...localWidgets.filter((w) => !w.visible).map((w) => ({ ...w }))]);
  };

  const handleToggleVisibility = (widgetId: string) => {
    const newWidgets = localWidgets.map((w) =>
      w.id === widgetId ? { ...w, visible: !w.visible } : { ...w }
    );

    const visibleWidgets = newWidgets.filter((w) => w.visible);
    visibleWidgets.forEach((w, i) => {
      w.position = i;
    });

    setLocalWidgets(newWidgets);
  };

  const handleSizeChange = (widgetId: string, size: WidgetSize) => {
    setLocalWidgets(
      localWidgets.map((w) => (w.id === widgetId ? { ...w, size } : w))
    );
  };

  const handleSave = () => {
    const copy = localWidgets.map((w) => ({ ...w }));
    copy.filter((w) => w.visible).forEach((w, i) => {
      w.position = i;
    });

    const sorted = copy.sort((a, b) => {
      if (a.visible !== b.visible) return a.visible ? -1 : 1;
      return a.position - b.position;
    });

    onWidgetsChange(sorted);
    onClose();
  };

  const bodyReady = useAfterPaint(isOpen);

  const getIcon = (type: string) => {
    const Icon = widgetMetadata[type]?.icon;
    return Icon ? <Icon className="h-5 w-5" /> : null;
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      {/* The body mounts a frame late, so the first focusable at open would be Reset to default:
          focus the dialog itself instead. */}
      <DialogContent
        className="overflow-x-hidden sm:max-w-2xl"
        onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}
      >
        <DialogHeader className="text-left">
          <DialogTitle>Customize dashboard</DialogTitle>
          <DialogDescription>
            Show, hide, resize and reorder the widgets on your dashboard.
          </DialogDescription>
        </DialogHeader>

        {!bodyReady ? <div className="h-[100dvh]" aria-hidden /> : (
        <div className="space-y-6 py-4">
          {/* The whole row is the switch's label, so the tap area is the row, not the 24 px switch. */}
          <label htmlFor="widget-fill-space" className="flex cursor-pointer items-center justify-between gap-4 rounded-md border border-border bg-secondary px-4 py-3">
            <span className="min-w-0">
              <span className="block text-sm font-medium">Fill space</span>
              <span className="block text-caption text-muted-foreground">Pack cards tightly with no gaps</span>
            </span>
            <Switch id="widget-fill-space" checked={fillSpace} onCheckedChange={onToggleFillSpace} />
          </label>

          <div>
            <h3 className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
              <span className="flex items-center gap-2">
                <Eye className="h-4 w-4" aria-hidden />
                Shown ({activeWidgets.length})
              </span>
              <span className="text-caption font-normal text-muted-foreground">
                Drag, or use the arrows, to reorder
              </span>
            </h3>

            {activeWidgets.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">
                Nothing shown. Add a widget from the list below.
              </p>
            ) : (
              <div className="space-y-2">
                {activeWidgets.map((widget, index) => {
                  const globalIndex = localWidgets.findIndex(
                    (w) => w.id === widget.id
                  );
                  const meta = widgetMetadata[widget.type];

                  return (
                    <div
                      key={widget.id}
                      draggable
                      onDragStart={() => handleDragStart(globalIndex)}
                      onDragOver={(e) => handleDragOver(e, globalIndex)}
                      onDragEnd={handleDragEnd}
                      className={cn(
                        // On a phone the controls take a second line; the name keeps the first.
                        'flex flex-wrap items-center gap-2 rounded-md border border-border bg-secondary p-2 transition-opacity sm:flex-nowrap sm:gap-3 sm:p-3',
                        draggedIndex === globalIndex &&
                          'opacity-50 ring-2 ring-primary'
                      )}
                    >
                      <div className="cursor-move" aria-hidden>
                        <GripVertical className="h-5 w-5 text-muted-foreground" />
                      </div>

                      <div className="text-muted-foreground">
                        {getIcon(widget.type)}
                      </div>

                      <div className="flex-1 min-w-0">
                        <p className="font-medium truncate">{meta?.title || widget.title}</p>
                        <p className="truncate text-caption text-muted-foreground">
                          {meta?.description}
                        </p>
                      </div>

                      <div className="flex w-full items-center justify-end gap-1 sm:w-auto sm:shrink-0 sm:gap-2">
                      <div className="flex shrink-0">
                        <Button variant="ghost" size="icon-sm" disabled={index === 0}
                          onClick={() => moveWidget(widget.id, -1)}
                          aria-label={`Move ${meta?.title || widget.title} up`}>
                          <ChevronUp className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button variant="ghost" size="icon-sm" disabled={index === activeWidgets.length - 1}
                          onClick={() => moveWidget(widget.id, 1)}
                          aria-label={`Move ${meta?.title || widget.title} down`}>
                          <ChevronDown className="h-4 w-4" aria-hidden />
                        </Button>
                      </div>

                      {/* Two choices, both visible (UI-RULES §7): it was a menu behind one button. */}
                      <span id={`widget-size-${widget.id}`} className="sr-only">Width of {meta?.title || widget.title}</span>
                      <Segmented<'half' | 'full'>
                        aria-labelledby={`widget-size-${widget.id}`}
                        className="shrink-0 bg-background/60"
                        value={isWideSize(widget.size) ? 'full' : 'half'}
                        onChange={(v) => handleSizeChange(widget.id, v)}
                        options={sizeOptions}
                      />

                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => handleToggleVisibility(widget.id)}
                        className="text-muted-foreground"
                        aria-label={`Hide ${meta?.title || widget.title}`}
                      >
                        <EyeOff className="h-4 w-4" aria-hidden />
                      </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <h3 className="mb-3 flex items-center gap-2 text-sm font-medium">
              <EyeOff className="h-4 w-4" aria-hidden />
              Hidden ({availableWidgets.length})
            </h3>

            {availableWidgets.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">
                Every widget is shown.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {availableWidgets.map((widget) => {
                  const meta = widgetMetadata[widget.type];

                  return (
                    <div
                      key={widget.id}
                      className="flex items-center gap-2 rounded-md border border-border p-2 sm:p-3"
                    >
                      <div className="text-muted-foreground" aria-hidden>
                        {getIcon(widget.type)}
                      </div>

                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate">
                          {meta?.title || widget.title}
                        </p>
                      </div>

                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => handleToggleVisibility(widget.id)}
                        aria-label={`Show ${meta?.title || widget.title}`}
                      >
                        <Plus className="h-4 w-4" aria-hidden />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        )}

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between sm:gap-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { onReset(); onClose(); }}
            className="w-full text-muted-foreground sm:w-auto"
          >
            <RotateCcw className="h-4 w-4" aria-hidden />
            Reset to default
          </Button>
          <div className="flex w-full gap-2 sm:w-auto">
            <Button variant="ghost" onClick={onClose} className="flex-1 sm:flex-none">
              Cancel
            </Button>
            <Button onClick={handleSave} className="flex-1 sm:flex-none">Save changes</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
