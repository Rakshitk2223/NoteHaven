// The Launcher's two small reads beyond what the dashboard already loads:
// Library's commands and project texts, and how many files the Vault holds.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { mergeProjectItems, type CommandLike, type FolderLike, type ProjectItemKind, type PromptLike } from '@/lib/project-items';

export interface LauncherCommand {
  /** Unique across both tables: 'command:12' or 'text:7'. */
  key: string;
  kind: ProjectItemKind;
  label: string;
  /** What Copy puts on the clipboard. */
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

const SHOWN = 3;

/**
 * His commands plus the Prompts items filed under a project's name (mergeProjectItems,
 * the same match Library uses). Pinned first, then favourites, then the 3 most recently
 * added or edited (copies aren't recorded anywhere). Empty only when he has none at all.
 */
async function fetchLauncherCommands(): Promise<LauncherCommands> {
  const user = await uid();
  // One round trip of latency, not three in a row.
  // shortcut: reads every command and every categorised prompt; page it if either passes ~2,000 rows.
  const [cmds, prompts, folders] = await Promise.all([
    supabase.from('commands').select('id, folder_id, label, command, is_pinned, is_favorited, updated_at, created_at').eq('user_id', user),
    supabase.from('prompts').select('id, title, prompt_text, category, is_pinned, is_favorited, created_at').eq('user_id', user).not('category', 'is', null),
    supabase.from('snippet_folders').select('id, name').eq('user_id', user),
  ]);
  if (cmds.error) throw cmds.error;
  if (prompts.error) throw prompts.error;
  if (folders.error) throw folders.error;
  const commands = (cmds.data ?? []) as CommandLike[];
  const folderList = (folders.data ?? []) as FolderLike[];
  const inProject = mergeProjectItems(commands, (prompts.data ?? []) as PromptLike[], folderList);
  // mergeProjectItems leaves out commands with no project; the panel still shows those.
  const filed = new Set(inProject.filter((i) => i.kind === 'command').map((i) => i.id));
  const unfiled = commands
    .filter((c) => !filed.has(c.id))
    .map((c) => ({ kind: 'command' as const, id: c.id, title: c.label, text: c.command, projectName: null as string | null,
      pinned: !!c.is_pinned, favourite: !!c.is_favorited, at: c.updated_at ?? c.created_at ?? null }));
  const all = [...inProject, ...unfiled].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  const items = (list: typeof all): LauncherCommand[] =>
    list.slice(0, SHOWN).map((i) => ({ key: `${i.kind}:${i.id}`, kind: i.kind, label: i.title, command: i.text, project: i.projectName }));
  const pinned = all.filter((i) => i.pinned);
  if (pinned.length) return { kind: 'pinned', items: items(pinned) };
  const fav = all.filter((i) => i.favourite);
  if (fav.length) return { kind: 'favourite', items: items(fav) };
  return { kind: 'recent', items: items(all) };
}

async function fetchVaultCount(): Promise<number> {
  const user = await uid();
  const { count, error } = await supabase.from('vault_files').select('*', { count: 'exact', head: true }).eq('user_id', user);
  if (error) throw error;
  return count ?? 0;
}

/** The note's body as stored (HTML), for the Notes door's first lines. */
async function fetchNoteBody(id: number): Promise<string> {
  const user = await uid();
  const { data, error } = await supabase.from('notes').select('content').eq('user_id', user).eq('id', id).maybeSingle();
  if (error) throw error;
  return data?.content ?? '';
}

export const useNoteBody = (id: number | undefined) =>
  useQuery({ queryKey: ['dashboardNoteBody', id], queryFn: () => fetchNoteBody(id!), enabled: id != null });

export const useLauncherCommands = () => useQuery({ queryKey: ['dashboardCommands'], queryFn: fetchLauncherCommands });
export const useVaultCount = () => useQuery({ queryKey: ['dashboardVaultCount'], queryFn: fetchVaultCount });
