import * as React from "react";
import { addDays, addWeeks, addMonths } from "date-fns";
import { Calendar as CalendarIcon, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { formatDateInRegion, formatMonthInRegion } from "@/lib/preferences";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface DatePickerProps {
  date: Date | undefined;
  setDate: (date: Date | undefined) => void;
  fromYear?: number;
  toYear?: number;
  placeholder?: string;
  className?: string;
  showClear?: boolean;
  /** "month": pick a month; `date` is then the 1st of that month, shown as "Dec 2026". */
  mode?: 'day' | 'month';
  /**
   * The trigger's id, so a `<Label htmlFor>` names it. A native label replaces the button's text
   * ("Dec 2026") for a screen reader; to keep the value heard, pass
   * `aria-labelledby={`${labelId} ${id}`}` (the label, then the trigger's own text).
   */
  id?: string;
  'aria-labelledby'?: string;
  'aria-label'?: string;
}

export function DatePicker({
  date,
  setDate,
  placeholder,
  className,
  showClear = true,
  mode = 'day',
  id,
  'aria-labelledby': labelledBy,
  'aria-label': ariaLabel,
}: DatePickerProps) {
  const isMonth = mode === 'month';
  const [isOpen, setIsOpen] = React.useState(false);
  const [viewDate, setViewDate] = React.useState(date || new Date());
  
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const thisMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const quickOptions = isMonth ? [
    { label: 'This month', date: thisMonth },
    { label: 'Last month', date: new Date(today.getFullYear(), today.getMonth() - 1, 1) },
  ] : [
    { label: 'Today', date: today },
    { label: 'Tomorrow', date: addDays(today, 1) },
    { label: 'In 3 days', date: addDays(today, 3) },
    { label: 'Next week', date: addWeeks(today, 1) },
    { label: 'In 2 weeks', date: addWeeks(today, 2) },
    { label: 'Next month', date: addMonths(today, 1) },
  ];
  
  const daysInMonth = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0).getDate();
  const firstDayOfMonth = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1).getDay();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const blanks = Array.from({ length: firstDayOfMonth }, (_, i) => i);
  
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  
  const handleDateSelect = (day: number) => {
    const selected = new Date(viewDate.getFullYear(), viewDate.getMonth(), day);
    setDate(selected);
    setIsOpen(false);
  };
  
  const handleQuickSelect = (selectedDate: Date) => {
    setDate(selectedDate);
    setIsOpen(false);
  };
  
  const isSelected = (day: number) => {
    if (!date) return false;
    return date.getDate() === day && 
           date.getMonth() === viewDate.getMonth() && 
           date.getFullYear() === viewDate.getFullYear();
  };
  
  const isToday = (day: number) => {
    return today.getDate() === day && 
           today.getMonth() === viewDate.getMonth() && 
           today.getFullYear() === viewDate.getFullYear();
  };
  
  const prevMonth = () => {
    setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1));
  };
  
  const nextMonth = () => {
    setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1));
  };
  
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <div className="relative flex items-center gap-1">
        <PopoverTrigger asChild>
          <Button
            id={id}
            aria-labelledby={labelledBy}
            aria-label={ariaLabel}
            variant="outline"
            type="button"
            className={cn(
              "w-full justify-start text-left font-normal h-[40px] px-3",
              !date && "text-muted-foreground",
              className
            )}
          >
            <CalendarIcon className="mr-2 h-4 w-4 flex-shrink-0" />
            <span className="truncate">
              {date ? (isMonth ? formatMonthInRegion(date) : formatDateInRegion(date)) : (placeholder ?? (isMonth ? 'Set month' : 'Set date'))}
            </span>
          </Button>
        </PopoverTrigger>
        {showClear && date && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-[40px] w-[40px] flex-shrink-0"
            aria-label={isMonth ? 'Clear month' : 'Clear date'}
            onClick={(e) => {
              e.preventDefault();
              setDate(undefined);
            }}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      <PopoverContent className="w-auto p-0" align="start">
        <div className="p-3 space-y-3">
          {/* Quick Select Options */}
          <div className="grid grid-cols-2 gap-2">
            {quickOptions.map((option) => (
              <Button
                key={option.label}
                type="button"
                variant="outline"
                size="sm"
                className="text-xs h-[32px]"
                onClick={() => handleQuickSelect(option.date)}
              >
                {option.label}
              </Button>
            ))}
          </div>
          
          {isMonth ? (
          <div className="border-t pt-3">
            {/* Year navigation, then the twelve months */}
            <div className="flex items-center justify-between mb-3">
              <Button type="button" variant="ghost" size="sm" aria-label="Previous year" onClick={() => setViewDate(new Date(viewDate.getFullYear() - 1, 0, 1))} className="h-[32px] w-[32px] p-0 touch:min-w-[44px]">
                ←
              </Button>
              <div className="font-semibold text-sm tabular-nums">{viewDate.getFullYear()}</div>
              <Button type="button" variant="ghost" size="sm" aria-label="Next year" onClick={() => setViewDate(new Date(viewDate.getFullYear() + 1, 0, 1))} className="h-[32px] w-[32px] p-0 touch:min-w-[44px]">
                →
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-[8px]">
              {monthNames.map((name, m) => {
                const selected = !!date && date.getFullYear() === viewDate.getFullYear() && date.getMonth() === m;
                const current = today.getFullYear() === viewDate.getFullYear() && today.getMonth() === m;
                return (
                  <Button
                    key={name}
                    type="button"
                    variant={selected ? "default" : "ghost"}
                    size="sm"
                    aria-pressed={selected}
                    className={cn("h-[40px] w-[72px] p-0 font-normal text-[14px]", current && !selected && "border border-primary")}
                    onClick={() => { setDate(new Date(viewDate.getFullYear(), m, 1)); setIsOpen(false); }}
                  >
                    {name}
                  </Button>
                );
              })}
            </div>
          </div>
          ) : (
          <div className="border-t pt-3">
            {/* Month/Year Navigation */}
            <div className="flex items-center justify-between mb-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Previous month"
                onClick={prevMonth}
                className="h-[32px] w-[32px] p-0 touch:min-w-[44px]"
              >
                ←
              </Button>
              <div className="font-semibold text-sm">
                {monthNames[viewDate.getMonth()]} {viewDate.getFullYear()}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Next month"
                onClick={nextMonth}
                className="h-[32px] w-[32px] p-0 touch:min-w-[44px]"
              >
                →
              </Button>
            </div>
            
            {/* Calendar Grid */}
            <div className="grid grid-cols-7 gap-1">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => (
                <div key={day} className="text-center text-xs font-medium text-muted-foreground h-[32px] flex items-center justify-center">
                  {day}
                </div>
              ))}
              {blanks.map((i) => (
                <div key={`blank-${i}`} className="h-[32px]" />
              ))}
              {days.map((day) => (
                <Button
                  key={day}
                  type="button"
                  variant={isSelected(day) ? "default" : "ghost"}
                  size="sm"
                  className={cn(
                    "h-[36px] w-[36px] p-0 font-normal text-[14px] touch:min-w-[44px]",
                    isToday(day) && !isSelected(day) && "border border-primary",
                    isSelected(day) && "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground"
                  )}
                  onClick={() => handleDateSelect(day)}
                >
                  {day}
                </Button>
              ))}
            </div>
          </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}