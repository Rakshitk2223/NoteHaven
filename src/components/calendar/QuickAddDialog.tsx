import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/settings/primitives";
import { format } from "date-fns";
import { useToast } from "@/components/ui/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { dateToYMD } from "@/lib/date-utils";
import { CheckSquare, Cake, Clock } from "lucide-react";
import { birthdayYMD } from '@/lib/birthday-year';

type Kind = 'task' | 'birthday' | 'countdown';
const KINDS: { value: Kind; label: string; icon: typeof CheckSquare }[] = [
  { value: 'task', label: 'Task', icon: CheckSquare },
  { value: 'birthday', label: 'Birthday', icon: Cake },
  { value: 'countdown', label: 'Countdown', icon: Clock },
];

interface QuickAddDialogProps {
  date: Date | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

export const QuickAddDialog = ({ date, open, onOpenChange, onSuccess }: QuickAddDialogProps) => {
  const { toast } = useToast();
  const [taskText, setTaskText] = useState('');
  const [birthdayName, setBirthdayName] = useState('');
  const [birthdayYear, setBirthdayYear] = useState('');
  const [countdownName, setCountdownName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<Kind>('task');

  const handleAddTask = async () => {
    if (!taskText.trim() || !date) return;

    setIsLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error('Not authenticated');

      const { error } = await supabase.from('tasks').insert([{
        user_id: user.id,
        task_text: taskText.trim(),
        due_date: dateToYMD(date),
        is_completed: false,
      }]);

      if (error) throw error;

      toast({
        title: 'Task added',
        description: format(date, 'EEEE, d MMMM'),
      });

      setTaskText('');
      onOpenChange(false);
      onSuccess();
    } catch (error) {
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to add task',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddCountdown = async () => {
    if (!countdownName.trim() || !date) return;

    setIsLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error('Not authenticated');

      const { error } = await supabase.from('countdowns').insert([{
        user_id: user.id,
        event_name: countdownName.trim(),
        event_date: dateToYMD(date),
      }]);
      if (error) throw error;

      toast({ title: 'Countdown added', description: format(date, 'EEEE, d MMMM') });
      setCountdownName('');
      onOpenChange(false);
      onSuccess();
    } catch (error) {
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to add countdown',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  // undefined = invalid; null = left blank ("year unknown", stored as NO_BIRTH_YEAR).
  // A blank year used to save THIS year, so the person "turned 0" forever.
  const validateBirthdayYear = (year: string): number | null | undefined => {
    if (!year.trim()) return null;

    const yearNum = parseInt(year, 10);
    const currentYear = new Date().getFullYear();
    
    if (isNaN(yearNum) || yearNum < 1900 || yearNum > currentYear) {
      return undefined;
    }
    
    return yearNum;
  };

  const handleAddBirthday = async () => {
    if (!birthdayName.trim() || !date) return;

    // Validate year before proceeding
    const validatedYear = validateBirthdayYear(birthdayYear);
    if (validatedYear === undefined) {
      toast({
        title: 'Invalid year',
        description: `Please enter a valid year between 1900 and ${new Date().getFullYear()}`,
        variant: 'destructive',
      });
      return;
    }

    setIsLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error('Not authenticated');

      const month = date.getMonth() + 1;
      const day = date.getDate();
      const dateString = birthdayYMD(validatedYear, month, day);

      const { error } = await supabase.from('birthdays').insert([{
        user_id: user.id,
        name: birthdayName.trim(),
        date_of_birth: dateString,
      }]);

      if (error) throw error;

      toast({
        title: 'Birthday added',
        description: `${birthdayName}'s birthday added`,
      });

      setBirthdayName('');
      setBirthdayYear('');
      onOpenChange(false);
      onSuccess();
    } catch (error) {
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to add birthday',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const formattedDate = date ? format(date, 'EEEE, d MMMM') : '';

  // Clear the form on close — reopening for a different day used to show the
  // text you'd abandoned on the previous one.
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setTaskText('');
      setBirthdayName('');
      setBirthdayYear('');
      setCountdownName('');
    }
    onOpenChange(next);
  };

  const ready = activeTab === 'task' ? !!taskText.trim()
    : activeTab === 'birthday' ? !!birthdayName.trim()
    : !!countdownName.trim();

  // One form, one primary: Enter or the footer button adds whichever kind is picked.
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || isLoading) return;
    if (activeTab === 'task') void handleAddTask();
    else if (activeTab === 'birthday') void handleAddBirthday();
    else void handleAddCountdown();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Add to {formattedDate}</DialogTitle>
          </DialogHeader>

          <span id="quick-add-kind" className="sr-only">What to add</span>
          <Segmented
            value={activeTab}
            onChange={(v) => setActiveTab(v)}
            options={KINDS}
            aria-labelledby="quick-add-kind"
            className="w-full"
          />

          {activeTab === 'task' && (
            <div className="space-y-2">
              <Label htmlFor="task-text">Task</Label>
              <Input
                id="task-text"
                placeholder="What needs doing?"
                value={taskText}
                maxLength={500}
                autoFocus
                onChange={(e) => setTaskText(e.target.value)}
              />
            </div>
          )}

          {activeTab === 'birthday' && (
            <>
              <div className="space-y-2">
                <Label htmlFor="birthday-name">Name</Label>
                <Input
                  id="birthday-name"
                  placeholder="Whose birthday is it?"
                  value={birthdayName}
                  maxLength={100}
                  autoFocus
                  onChange={(e) => setBirthdayName(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="birthday-year">Birth year <span className="text-muted-foreground">(optional)</span></Label>
                <Input
                  id="birthday-year"
                  inputMode="numeric"
                  placeholder="e.g. 1990"
                  value={birthdayYear}
                  maxLength={4}
                  onChange={(e) => setBirthdayYear(e.target.value.replace(/\D/g, ''))}
                />
                <p className="text-caption text-muted-foreground">Leave it blank if you don’t know it.</p>
              </div>
            </>
          )}

          {activeTab === 'countdown' && (
            <div className="space-y-2">
              <Label htmlFor="countdown-name">Event</Label>
              <Input
                id="countdown-name"
                placeholder="e.g. Launch day"
                value={countdownName}
                maxLength={100}
                autoFocus
                onChange={(e) => setCountdownName(e.target.value)}
              />
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => handleOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!ready || isLoading}>
              {isLoading ? 'Adding…' : activeTab === 'task' ? 'Add task' : activeTab === 'birthday' ? 'Add birthday' : 'Add countdown'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
