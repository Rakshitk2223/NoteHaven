// The Launcher's two small reads beyond what the dashboard already loads:
// pinned commands (Library) and how many files the Vault holds.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export interface LauncherCommand {
  id: number;
  label: string;
  command: string;
  /** Its project (snippet folder) name: two projects' "run backend" looked identical. */
  project: string | null;
}

const uid = async (): Promise<string> => {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id) throw new Error('Not signed in');
  return session.user.id;
};

export type LauncherCommandsKind = 'pinned' | 'favourite' | 'recent';
export interface LauncherCommands {
  kind: LauncherCommandsKind;
  items: LauncherCommand[];
}

/**
 * Pinned first, then favourites, then the 3 he edited most recently (copies
 * aren't recorded anywhere, so "recent" means recently added or edited).
 * Empty only when he has no commands at all.
 */
async function fetchLauncherCommands(): Promise<LauncherCommands> {
  const user = await uid();
  const base = () => supabase.from('commands').select('id, label, command, snippet_folders(name)').eq('user_id', user).limit(3);
  const ordered = () => base().order('sort_order', { ascending: true }).order('created_at', { ascending: true });
  // All three at once: one round trip of latency, not three in a row.
  const [pinned, fav, recent] = await Promise.all([
    ordered().eq('is_pinned', true),
    ordered().eq('is_favorited', true),
    base().order('updated_at', { ascending: false, nullsFirst: false }),
  ]);
  type Row = { id: number; label: string; command: string; snippet_folders: { name: string } | null };
  const items = (rows: Row[] | null): LauncherCommand[] =>
    (rows ?? []).map((r) => ({ id: r.id, label: r.label, command: r.command, project: r.snippet_folders?.name ?? null }));
  if (pinned.error) throw pinned.error;
  if (pinned.data?.length) return { kind: 'pinned', items: items(pinned.data as Row[]) };
  if (fav.error) throw fav.error;
  if (fav.data?.length) return { kind: 'favourite', items: items(fav.data as Row[]) };
  if (recent.error) throw recent.error;
  return { kind: 'recent', items: items(recent.data as Row[]) };
}

async function fetchVaultCount(): Promise<number> {
  const user = await uid();
  const { count, error } = await supabase.from('vault_files').select('*', { count: 'exact', head: true }).eq('user_id', user);
  if (error) throw error;
  return count ?? 0;
}

export const useLauncherCommands = () => useQuery({ queryKey: ['dashboardCommands'], queryFn: fetchLauncherCommands });
export const useVaultCount = () => useQuery({ queryKey: ['dashboardVaultCount'], queryFn: fetchVaultCount });
