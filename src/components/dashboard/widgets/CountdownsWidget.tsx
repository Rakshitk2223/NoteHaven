import { useState } from 'react';
import { Plus, Trash2, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/DatePicker';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog';
import { WidgetWrapper } from '../WidgetWrapper';
import { dateToYMD, parseYMD } from '@/lib/date-utils';
import type { WidgetProps } from '@/lib/dashboard';

interface Countdown {
  id: number;
  event_name: string;
  event_date: string;
}

interface CountdownsWidgetProps extends WidgetProps {
  countdowns: Countdown[];
  onAdd: (name: string, date: string) => Promise<void>;
  /** Asks the page to delete — the page owns the confirmation step. */
  onDelete: (id: number) => void;
}

export function CountdownsWidget({
  widget,
  countdowns,
  isLoading,
  onAdd,
  onDelete
}: CountdownsWidgetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDate, setNewDate] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  const handleAdd = async () => {
    if (!newName.trim() || !newDate) return;
    setIsAdding(true);
    await onAdd(newName.trim(), newDate);
    setIsAdding(false);
    setNewName('');
    setNewDate('');
    setIsOpen(false);
  };

  // Whole calendar days between today and the event, both taken as local dates.
  // `new Date('2026-08-14')` parses as UTC midnight, so comparing it against a
  // local `now` reported today's events as "Tomorrow" for the first 5½ hours of
  // every IST day. parseYMD keeps both sides in local time.
  const calculateDays = (dateStr: string) => {
    const target = parseYMD(dateStr.slice(0, 10));
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = target.getTime() - today.getTime();
    // Signed: negative = already passed. Clamping to 0 made every past event read
    // "Today!" forever (audit F-D02).
    return Math.round(diff / (1000 * 60 * 60 * 24));
  };

  // Upcoming first (soonest first), then passed ones (most recent first) so they
  // stay visible for cleanup instead of crowding out the real upcoming events.
  const ordered = countdowns
    .map((c) => ({ ...c, days: calculateDays(c.event_date) }))
    .sort((a, b) => {
      if ((a.days < 0) !== (b.days < 0)) return a.days < 0 ? 1 : -1;
      return a.days < 0 ? b.days - a.days : a.days - b.days;
    });

  const addDate = newDate ? parseYMD(newDate) : undefined;

  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={countdowns.length === 0}
      empty={{ icon: Clock, title: 'No countdowns yet', description: 'Add a date you’re counting down to.' }}
      action={
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" size="sm" className="-mr-2">
              <Plus className="h-4 w-4" aria-hidden />
              Add
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add countdown</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="countdown-name">Event</Label>
                <Input
                  id="countdown-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Launch day"
                />
              </div>
              <div className="space-y-2">
                <Label>Date</Label>
                <DatePicker
                  date={addDate}
                  setDate={(d) => setNewDate(d ? dateToYMD(d) : '')}
                  placeholder="Pick a date"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setIsOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleAdd} disabled={!newName.trim() || !newDate || isAdding}>
                {isAdding ? 'Adding…' : 'Add countdown'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      }
    >
      <ul className="divide-y divide-border">
        {ordered.slice(0, 5).map((countdown) => {
          const days = countdown.days;
          return (
            <li key={countdown.id} className="group flex min-h-11 touch:min-h-[44px] items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{countdown.event_name}</p>
                <p className="text-caption text-muted-foreground">
                  {days < 0
                    ? `Passed ${days === -1 ? 'yesterday' : `${-days} days ago`}`
                    : days === 0
                    ? 'Today'
                    : days === 1
                    ? 'Tomorrow'
                    : `${days} days to go`}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete countdown ${countdown.event_name}`}
                className="opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                onClick={() => onDelete(countdown.id)}
              >
                <Trash2 className="h-4 w-4 text-destructive" aria-hidden />
              </Button>
            </li>
          );
        })}
      </ul>
    </WidgetWrapper>
  );
}
