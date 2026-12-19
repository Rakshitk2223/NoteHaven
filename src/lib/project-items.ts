// One list per project: its commands plus the Prompts ("Saved text") items whose
// category has the same name as the project (a snippet_folders row). Nothing moves
// between tables; the match is made at read time. Pure: no Supabase import, so the
// Dashboard, Library and tests can all use it.

export type ProjectItemKind = 'command' | 'text';

export interface ProjectItem {
  kind: ProjectItemKind;
  id: number;
  title: string;
  /** What gets copied: the command, or the saved text. */
  text: string;
  projectId: number;
  projectName: string;
  pinned: boolean;
  favourite: boolean;
  /** Last change (commands) or creation (prompts have no updated_at). */
  at: string | null;
}

export interface CommandLike {
  id: number;
  folder_id: number | null;
  label: string;
  command: string;
  is_pinned?: boolean | null;
  is_favorited?: boolean | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export interface PromptLike {
  id: number;
  title: string | null;
  prompt_text: string;
  category: string | null;
  is_pinned?: boolean | null;
  is_favorited?: boolean | null;
  created_at?: string | null;
}

export interface FolderLike {
  id: number;
  name: string;
}

const key = (s: string) => s.trim().toLowerCase();

/** The project a Prompts category belongs to, by name (case and outer spaces ignored). */
export function projectForCategory(
  category: string | null | undefined,
  folders: FolderLike[],
): FolderLike | null {
  if (!category || !category.trim()) return null;
  const k = key(category);
  return folders.find((f) => key(f.name) === k) ?? null;
}

/**
 * Commands that sit in a project plus the prompts whose category names a project,
 * newest first. Commands without a project and prompts whose category matches no
 * project are left out (they still live on their own tabs).
 */
export function mergeProjectItems(
  commands: CommandLike[],
  prompts: PromptLike[],
  folders: FolderLike[],
): ProjectItem[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const items: ProjectItem[] = [];
  for (const c of commands) {
    const f = c.folder_id == null ? undefined : byId.get(c.folder_id);
    if (!f) continue;
    items.push({
      kind: 'command',
      id: c.id,
      title: c.label,
      text: c.command,
      projectId: f.id,
      projectName: f.name,
      pinned: !!c.is_pinned,
      favourite: !!c.is_favorited,
      at: c.updated_at ?? c.created_at ?? null,
    });
  }
  for (const p of prompts) {
    const f = projectForCategory(p.category, folders);
    if (!f) continue;
    items.push({
      kind: 'text',
      id: p.id,
      title: p.title?.trim() || p.prompt_text.split('\n')[0].slice(0, 80),
      text: p.prompt_text,
      projectId: f.id,
      projectName: f.name,
      pinned: !!p.is_pinned,
      favourite: !!p.is_favorited,
      at: p.created_at ?? null,
    });
  }
  // ISO timestamps compare as strings; missing dates sort last. Array.sort is stable.
  return items.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
}

/** Items grouped by project, in first-seen order; projects with no items don't appear. */
export function groupByProject(items: ProjectItem[]): { projectId: number; projectName: string; items: ProjectItem[] }[] {
  const groups = new Map<number, { projectId: number; projectName: string; items: ProjectItem[] }>();
  for (const it of items) {
    let g = groups.get(it.projectId);
    if (!g) {
      g = { projectId: it.projectId, projectName: it.projectName, items: [] };
      groups.set(it.projectId, g);
    }
    g.items.push(it);
  }
  return [...groups.values()];
}
