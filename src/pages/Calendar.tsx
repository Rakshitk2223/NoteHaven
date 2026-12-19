import { useState, useEffect, useRef } from 'react';
import { useDocumentTitle } from "@/hooks/use-document-title";
import { useSearchParams } from 'react-router-dom';
import AppSidebar from '@/components/AppSidebar';
import { MonthView } from '@/components/calendar/MonthView';
import { WeekView } from '@/components/calendar/WeekView';
import { AgendaView } from '@/components/calendar/AgendaView';
import { CalendarHeader } from '@/components/calendar/CalendarHeader';
import { DayDetailModal } from '@/components/calendar/DayDetailModal';
import { QuickAddDialog } from '@/components/calendar/QuickAddDialog';
import { useCalendar } from '@/hooks/useCalendar';
import type { CalendarEvent, CalendarView } from '@/types/calendar';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { useSidebar } from '@/contexts/SidebarContext';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Loader2, CalendarX, Menu, Plus } from 'lucide-react';
import { parseYMD } from '@/lib/date-utils';

/** `?date=YYYY-MM-DD`, ignoring anything that isn't a real date. */
function readDateParam(raw: string | null): Date | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const parsed = parseYMD(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const VIEW_KEY = 'calendarView';
const VIEWS: CalendarView[] = ['month', 'week', 'agenda'];

// His last view wins; the first time, a phone opens on Agenda (month cells there
// are ~55 px wide and the chips read "S…", "M…") and anything wider on Month.
function initialView(): CalendarView {
  try {
    const stored = localStorage.getItem(VIEW_KEY) as CalendarView | null;
    if (stored && VIEWS.includes(stored)) return stored;
  } catch { /* ignore */ }
  try {
    if (window.matchMedia('(max-width: 639px)').matches) return 'agenda';
  } catch { /* ignore */ }
  return 'month';
}

const Calendar = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setViewState] = useState<CalendarView>(initialView);
  const setView = (v: CalendarView) => {
    setViewState(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ }
  };
  // Seed straight from the URL so a ?date= link lands on the right month
  // instead of flashing today's and then jumping.
  const [currentDate, setCurrentDate] = useState(
    () => readDateParam(new URLSearchParams(window.location.search).get('date')) ?? new Date()
  );
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [quickAddDate, setQuickAddDate] = useState<Date | null>(null);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const { toggle: toggleSidebar } = useSidebar();

  const { events, loading, initialLoading, error, filters, setFilters, refetch, setTaskCompleted } = useCalendar(currentDate, view);
  const { toast } = useToast();

  // Tick a task from the day view: flips at once, the write follows, a failure
  // flips it back. Done offers Undo, as on the Tasks page.
  const toggleTask = async (event: CalendarEvent, { undo = false } = {}) => {
    const taskId = Number(event.data?.id);
    if (!taskId) return;
    const next = !event.data.completed;
    setTaskCompleted(event.id, next);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) throw new Error('Not signed in');
      const { error: writeError } = await supabase
        .from('tasks')
        .update({ is_completed: next })
        .eq('id', taskId)
        .eq('user_id', userId);
      if (writeError) throw writeError;
      if (next && !undo) {
        toast({
          title: 'Task done',
          description: event.title,
          action: (
            <ToastAction altText="Undo" onClick={() => void toggleTask({ ...event, data: { ...event.data, completed: true } }, { undo: true })}>
              Undo
            </ToastAction>
          ),
        });
      }
    } catch {
      setTaskCompleted(event.id, !next);
      toast({ title: 'Couldn’t update the task', description: 'Check your connection and try again.', variant: 'destructive' });
    }
  };

  // Open the day detail for a ?date= link once its events have loaded, then
  // drop the param so paging around doesn't keep snapping back to it.
  const consumedDateParam = useRef(false);
  useDocumentTitle("Calendar");
  useEffect(() => {
    if (consumedDateParam.current || loading) return;
    const target = readDateParam(searchParams.get('date'));
    if (!target) return;
    consumedDateParam.current = true;
    setSelectedDate(target);
    const next = new URLSearchParams(searchParams);
    next.delete('date');
    setSearchParams(next, { replace: true });
  }, [loading, searchParams, setSearchParams]);

  const handleDateClick = (date: Date) => {
    setSelectedDate(date);
  };

  const openQuickAddFor = (date: Date) => {
    setQuickAddDate(date);
    setIsQuickAddOpen(true);
  };

  const handleOpenQuickAdd = () => {
    if (selectedDate) openQuickAddFor(selectedDate);
  };

  const handleQuickAddSuccess = () => {
    refetch();
  };

  // Check if any filters are active (at least one is checked)
  const hasActiveFilters = Object.values(filters).some(v => v);

  // Check if any events match the current filters
  const hasMatchingEvents = events.length > 0;

  return (
    <div className="min-h-screen">
      <div className="flex">
        <AppSidebar />

        <div className="flex-1 min-w-0">
          {/* The visible h1 is the phone header's; desktop's month title is an h2, so it gets a hidden one. */}
          <h1 className="hidden lg:block lg:sr-only">Calendar</h1>
          {/* Mobile Header */}
          <div className="lg:hidden sticky top-0 z-30 flex items-center justify-between p-4 pt-[calc(1rem+env(safe-area-inset-top))] border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <Button variant="ghost" size="icon" onClick={toggleSidebar} className="touch-manipulation" aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </Button>
            <h1 className="text-base font-semibold text-foreground">Calendar</h1>
            {/* Below lg the one Add lives here, in thumb reach; CalendarHeader's is desktop-only. */}
            <Button size="icon" className="h-11 w-11" onClick={() => openQuickAddFor(selectedDate ?? new Date())} aria-label="Add to the calendar">
              <Plus className="h-5 w-5" aria-hidden />
            </Button>
          </div>

          <div className="p-4 lg:p-6">
          <CalendarHeader
            currentDate={currentDate}
            view={view}
            onViewChange={setView}
            onNavigate={setCurrentDate}
            filters={filters}
            onFilterChange={setFilters}
            onAddEvent={() => openQuickAddFor(selectedDate ?? new Date())}
          />

          <div className="mt-4">
            {/* Spinner on the first load only: paging and quick-add refresh behind the grid. */}
            {initialLoading ? (
              <div className="flex items-center justify-center h-[400px]">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
              </div>
            ) : error ? (
              /* A failed fetch used to render as "no events match your
                 filters", which sent you hunting through the checkboxes. */
              <div className="flex flex-col items-start gap-3 rounded-md border border-border bg-card p-4 md:p-6">
                <p className="text-sm text-foreground">The calendar didn’t load.</p>
                <Button variant="outline" onClick={() => refetch()}>Retry</Button>
              </div>
            ) : !hasActiveFilters ? (
              <div className="rounded-md border border-border bg-card">
                <EmptyState icon={CalendarX} title="Nothing selected to show" description="Turn on at least one type above." />
              </div>
            ) : (
              <>
                {!hasMatchingEvents && (
                  <p className="mb-4 rounded-md bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">
                    Nothing on the calendar for this period. Tap a day to add to it.
                  </p>
                )}
                {view === 'month' ? (
                  <MonthView
                    currentDate={currentDate}
                    events={events}
                    onDateClick={handleDateClick}
                    selectedDate={selectedDate}
                  />
                ) : view === 'agenda' ? (
                  <AgendaView
                    events={events}
                    onDateClick={handleDateClick}
                  />
                ) : (
                  <WeekView
                    currentDate={currentDate}
                    events={events}
                    onDateClick={handleDateClick}
                  />
                )}
              </>
            )}
          </div>
          </div>
        </div>
      </div>

      {/* Day Detail Modal */}
      <DayDetailModal
        date={selectedDate}
        events={events}
        onClose={() => setSelectedDate(null)}
        onAddEvent={handleOpenQuickAdd}
        onToggleTask={(e) => void toggleTask(e)}
      />

      {/* Quick Add Dialog */}
      <QuickAddDialog
        date={quickAddDate}
        open={isQuickAddOpen}
        onOpenChange={setIsQuickAddOpen}
        onSuccess={handleQuickAddSuccess}
      />
    </div>
  );
};

export default Calendar;
