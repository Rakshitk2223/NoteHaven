// The Launcher's two small reads beyond what the dashboard already loads:
// pinned commands (Library) and how many files the Vault holds.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export interface LauncherCommand {
  id: number;
  label: string;
  command: string;
}

const uid = async (): Promise<string> => {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id) throw new Error('Not signed in');
  return session.user.id;
};

/** Pinned first; with nothing pinned, his favourites stand in. Three at most. */
async function fetchPinnedCommands(): Promise<LauncherCommand[]> {
  const user = await uid();
  const base = () => supabase.from('commands').select('id, label, command').eq('user_id', user)
    .order('sort_order', { ascending: true }).order('created_at', { ascending: true }).limit(3);
  const pinned = await base().eq('is_pinned', true);
  if (pinned.error) throw pinned.error;
  if (pinned.data?.length) return pinned.data;
  const fav = await base().eq('is_favorited', true);
  if (fav.error) throw fav.error;
  return fav.data ?? [];
}

async function fetchVaultCount(): Promise<number> {
  const user = await uid();
  const { count, error } = await supabase.from('vault_files').select('*', { count: 'exact', head: true }).eq('user_id', user);
  if (error) throw error;
  return count ?? 0;
}

export const usePinnedCommands = () => useQuery({ queryKey: ['dashboardPinnedCommands'], queryFn: fetchPinnedCommands });
export const useVaultCount = () => useQuery({ queryKey: ['dashboardVaultCount'], queryFn: fetchVaultCount });
