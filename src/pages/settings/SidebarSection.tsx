import { useEffect, useState } from 'react';
import { PanelLeft, GripVertical, RotateCcw, ChevronUp, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/use-toast';
import { useSidebar } from '@/contexts/SidebarContext';
import { cn } from '@/lib/utils';
import { SettingsSection, SettingRow } from '@/components/settings/primitives';

interface SidebarItem { name: string; href: string; }

// Must stay in sync with `defaultMainNavigation` in AppSidebar.tsx — an item
// missing here is still rendered in the rail (AppSidebar appends unknown
// defaults) but can never be reordered. Wishlist had drifted out that way.
const DEFAULT_ORDER: SidebarItem[] = [
  { name: 'Dashboard', href: '/dashboard' },
  { name: 'Media', href: '/media' },
  { name: 'Library', href: '/library' },
  { name: 'Notes', href: '/notes' },
  { name: 'Vault', href: '/vault' },
  { name: 'Calendar', href: '/calendar' },
  { name: 'Tasks', href: '/tasks' },
  { name: 'Work', href: '/work' },
  { name: 'Money Ledger', href: '/ledger' },
  { name: 'Subscriptions', href: '/subscriptions' },
  { name: 'Wishlist', href: '/wishlist' },
  { name: 'Recipes', href: '/recipes' },
  { name: 'Birthdays', href: '/birthdays' },
  { name: 'Bucket List', href: '/bucket-list' },
];

const STORAGE_KEY = 'sidebar-order';

export function SidebarSection() {
  const { toast } = useToast();
  const { isCollapsed, setCollapsed } = useSidebar();
  const [items, setItems] = useState<SidebarItem[]>(DEFAULT_ORDER);
  const [dragged, setDragged] = useState<number | null>(null);

  // Load saved order, dropping stale names and appending any newly-added items.
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved) as SidebarItem[];
      const valid = new Set(DEFAULT_ORDER.map((i) => i.name));
      const kept = parsed.filter((i) => valid.has(i.name));
      const have = new Set(kept.map((i) => i.name));
      const merged = [...kept];
      DEFAULT_ORDER.filter((i) => !have.has(i.name)).forEach((i) => {
        const idx = DEFAULT_ORDER.findIndex((d) => d.name === i.name);
        if (idx <= merged.length) merged.splice(idx, 0, i); else merged.push(i);
      });
      setItems(merged);
    } catch { setItems(DEFAULT_ORDER); }
  }, []);

  const onDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (dragged === null || dragged === index) return;
    const next = [...items];
    const [moved] = next.splice(dragged, 1);
    next.splice(index, 0, moved);
    setItems(next);
    setDragged(index);
  };

  // Every other setting applies at once, so the order does too: no "Save order" step.
  const persist = (next: SidebarItem[]) => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    window.dispatchEvent(new CustomEvent('sidebar-order-changed'));
  };

  // Move up / down: the keyboard and iPhone path (HTML drag works with neither).
  const move = (index: number, delta: -1 | 1) => {
    const to = index + delta;
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    const [moved] = next.splice(index, 1);
    next.splice(to, 0, moved);
    setItems(next);
    persist(next);
  };

  const reset = () => {
    setItems(DEFAULT_ORDER);
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* private mode */ }
    window.dispatchEvent(new CustomEvent('sidebar-order-changed'));
    toast({ title: 'Sidebar order reset' });
  };

  return (
    <SettingsSection
      title="Sidebar"
      description="Reorder the navigation and set its default state."
      icon={PanelLeft}
    >
      <SettingRow label="Collapse sidebar" description="Show only icons in the navigation rail." htmlFor="sidebar-collapsed">
        <Switch id="sidebar-collapsed" checked={isCollapsed} onCheckedChange={setCollapsed} />
      </SettingRow>

      <SettingRow label="Navigation order" description="Drag, or use the arrows. Changes apply at once." stacked>
        <ul className="divide-y divide-border rounded-md border border-border" onDragOver={(e) => e.preventDefault()}>
          {items.map((item, index) => (
            <li
              key={item.name}
              draggable
              onDragStart={() => setDragged(index)}
              onDragOver={(e) => onDragOver(e, index)}
              onDragEnd={() => { setDragged(null); persist(items); }}
              className={cn(
                'flex items-center gap-3 py-1 pl-3 pr-1 transition-colors hover:bg-secondary/60',
                dragged === index && 'bg-primary/10',
              )}
            >
              <GripVertical className="h-4 w-4 shrink-0 cursor-move text-muted-foreground" aria-hidden />
              <span className="flex-1 truncate text-sm font-medium">{item.name}</span>
              <Button variant="ghost" size="icon-sm" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move ${item.name} up`}>
                <ChevronUp className="h-4 w-4" aria-hidden />
              </Button>
              <Button variant="ghost" size="icon-sm" disabled={index === items.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${item.name} down`}>
                <ChevronDown className="h-4 w-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <div className="pt-1">
          <Button variant="outline" size="sm" onClick={reset}><RotateCcw className="h-4 w-4" aria-hidden /> Reset order</Button>
        </div>
      </SettingRow>
    </SettingsSection>
  );
}

export default SidebarSection;
