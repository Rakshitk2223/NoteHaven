// A status change from the wall itself (a film's "Watched" on its poster): the
// same compare-and-swap writer as the title sheet (status-writer), with the same
// toasts: "Plan to Watch → Completed · Undo", Retry on a failure, "changed since".
import { createElement, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { logStatusChange } from '@/lib/media-progress-write';
import { kindOf } from '@/lib/media-types';
import { useToast } from '@/components/ui/use-toast';
import { ToastAction, type ToastActionElement } from '@/components/ui/toast';
import type { MediaItem } from '@/components/media/types';
import { createStatusWriter } from './status-writer';
import { WALL_KEY } from './useWallLibrary';

const action = (label: string, onClick: () => void) =>
  createElement(ToastAction, { altText: label, onClick }, label) as unknown as ToastActionElement;

export function useStatusSetter() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMemo(() => {
    const writer = createStatusWriter({
      update: async (id, from, to) => {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.user) return false;
        const { data, error } = await supabase.from('media_tracker').update({ status: to }).eq('id', id).eq('user_id', session.user.id).eq('status', from).select('id');
        if (error) throw error;
        return (data ?? []).length > 0;
      },
      patch: (id, status) => {
        for (const key of [WALL_KEY, ['dashboardMediaDoor'] as const]) qc.setQueryData<MediaItem[]>(key, (old) => old?.map((i) => (i.id === id ? { ...i, status } : i)));
      },
      isOffline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
      // A film's Watched (and its Undo) is a History line (migration 33; nothing before it).
      log: (id, from, to, kind) => {
        const type = qc.getQueryData<MediaItem[]>(WALL_KEY)?.find((i) => i.id === id)?.type;
        // History (the page and the title sheet's, both under 'mediaHistory') re-reads once the line exists.
        if (kindOf(type) === 'one-shot') void logStatusChange(id, from, to, kind).then(() => qc.invalidateQueries({ queryKey: ['mediaHistory'] }));
      },
      notify: (n) => {
        if (n.kind === 'saved') toast({ title: `${n.from} → ${n.to}`, action: action('Undo', () => { void n.undo(); }) });
        else if (n.kind === 'failed') toast({ title: n.text, description: 'The status is as it was.', variant: 'destructive', action: action('Retry', () => { void n.retry(); }) });
        else {
          void qc.invalidateQueries({ queryKey: WALL_KEY });
          toast({ title: 'Couldn’t change the status', description: 'It changed since.', variant: 'destructive' });
        }
      },
    });
    return {
      /** Set this title's status (guarded on the one he saw). */
      set: (item: Pick<MediaItem, 'id' | 'status'>, to: string, opts: { quiet?: boolean } = {}) => writer.write(item.id, item.status, to, opts),
    };
  }, [qc, toast]);
}
