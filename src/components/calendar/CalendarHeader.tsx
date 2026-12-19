import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { format, addMonths, subMonths, addWeeks, subWeeks, addDays, subDays, startOfWeek, endOfWeek } from 'date-fns';
import type { CalendarView, CalendarFilters } from '@/types/calendar';
import { EVENT_COLORS, EVENT_LABELS } from '@/lib/calendar';
import type { CalendarEventType } from '@/types/calendar';

interface CalendarHeaderProps {
  currentDate: Date;
  view: CalendarView;
  onViewChange: (view: CalendarView) => void;
  onNavigate: (date: Date) => void;
  filters: CalendarFilters;
  onFilterChange: (filters: CalendarFilters) => void;
  /** Opens Quick Add for the selected day (or today). The page previously had
   *  no add affordance at all — you had to click an existing day cell. */
  onAddEvent?: () => void;
}

const filterOrder: CalendarEventType[] = [
  'task',
  'birthday',
  'subscription',
  'countdown',
  'media',
  'note',
];

export const CalendarHeader = ({ 
  currentDate, 
  view, 
  onViewChange, 
  onNavigate,
  filters,
  onFilterChange,
  onAddEvent,
}: CalendarHeaderProps) => {
  const handlePrev = () => {
    if (view === 'month') {
      onNavigate(subMonths(currentDate, 1));
    } else if (view === 'agenda') {
      onNavigate(subDays(currentDate, 30));
    } else {
      onNavigate(subWeeks(currentDate, 1));
    }
  };

  const handleNext = () => {
    if (view === 'month') {
      onNavigate(addMonths(currentDate, 1));
    } else if (view === 'agenda') {
      onNavigate(addDays(currentDate, 30));
    } else {
      onNavigate(addWeeks(currentDate, 1));
    }
  };

  const handleToday = () => {
    onNavigate(new Date());
  };

  const handleFilterToggle = (key: keyof CalendarFilters) => {
    onFilterChange({
      ...filters,
      [key]: !filters[key],
    });
  };

  const getDisplayDate = () => {
    if (view === 'month') {
      return format(currentDate, 'MMMM yyyy');
    } else if (view === 'agenda') {
      return `${format(currentDate, 'MMM d')} – ${format(addDays(currentDate, 30), 'MMM d, yyyy')}`;
    } else {
      const weekStart = startOfWeek(currentDate);
      const weekEnd = endOfWeek(currentDate);
      return `${format(weekStart, 'MMM d')} - ${format(weekEnd, 'MMM d, yyyy')}`;
    }
  };

  return (
    <div className="space-y-4">
      {/* Main Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <div className="flex items-center gap-1 sm:gap-2 flex-shrink-0">
            <Button
              variant="ghost"
              size="icon"
              onClick={handlePrev}
              aria-label={`Previous ${view === 'month' ? 'month' : view === 'week' ? 'week' : 'days'}`}
              className="h-8 w-8"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={handleNext}
              aria-label={`Next ${view === 'month' ? 'month' : view === 'week' ? 'week' : 'days'}`}
              className="h-8 w-8"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <CalendarIcon className="hidden sm:block h-5 w-5 text-muted-foreground flex-shrink-0" />
            <h2 className="text-base sm:text-xl font-semibold truncate">{getDisplayDate()}</h2>
          </div>

          <Button variant="outline" size="sm" onClick={handleToday} className="flex-shrink-0">
            Today
          </Button>
        </div>

        {onAddEvent && (
          <Button variant="gradient" size="sm" onClick={onAddEvent} className="flex-shrink-0">
            <Plus className="h-4 w-4 sm:mr-1" />
            <span className="hidden sm:inline">Add</span>
          </Button>
        )}

        <div className="flex items-center gap-1 bg-muted rounded-lg p-1 flex-shrink-0">
          <Button
            variant={view === 'month' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => onViewChange('month')}
          >
            Month
          </Button>
          <Button
            variant={view === 'week' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => onViewChange('week')}
          >
            Week
          </Button>
          <Button
            variant={view === 'agenda' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => onViewChange('agenda')}
          >
            Agenda
          </Button>
        </div>
      </div>

      {/* Filters Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 bg-muted/50 rounded-lg">
        <span className="text-sm font-medium text-muted-foreground">Show:</span>
        {filterOrder.map((key) => (
          <div key={key} className="flex items-center space-x-2">
            <Checkbox
              id={`filter-${key}`}
              checked={filters[key]}
              onCheckedChange={() => handleFilterToggle(key)}
            />
            <Label
              htmlFor={`filter-${key}`}
              className="flex items-center gap-1.5 text-sm cursor-pointer"
            >
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: EVENT_COLORS[key] }}
              />
              {EVENT_LABELS[key]}
            </Label>
          </div>
        ))}
      </div>
    </div>
  );
};
