// Tag clean-up: which rows carry a tag, and what merging one tag into another moves. PURE.
//
// Every table that links a tag to a thing (supabase/migrations: 00_baseline_schema and
// 23_work_projects; each has tag_id → tags.id ON DELETE CASCADE). A new *_tags table goes here too.

export const TAG_JUNCTIONS = [
  { table: 'note_tags', key: 'note_id', one: 'note', many: 'notes' },
  { table: 'task_tags', key: 'task_id', one: 'task', many: 'tasks' },
  { table: 'media_tags', key: 'media_id', one: 'media title', many: 'media titles' },
  { table: 'prompt_tags', key: 'prompt_id', one: 'saved text', many: 'saved texts' },
  { table: 'code_snippet_tags', key: 'snippet_id', one: 'snippet', many: 'snippets' },
  { table: 'work_project_tags', key: 'project_id', one: 'work project', many: 'work projects' },
] as const;

export type JunctionTable = (typeof TAG_JUNCTIONS)[number]['table'];
/** The ids of the things carrying a tag, per table. */
export type TagLinks = Record<JunctionTable, number[]>;

export const emptyLinks = (): TagLinks =>
  Object.fromEntries(TAG_JUNCTIONS.map((j) => [j.table, []])) as unknown as TagLinks;

export const linkCount = (links: TagLinks): number =>
  TAG_JUNCTIONS.reduce((n, j) => n + links[j.table].length, 0);

/**
 * Merging `from` into `into`: the things that carry `from` but not yet `into` get `into`
 * (added first), then every `from` link goes, then the `from` tag. Re-running after a
 * half-done merge adds only what is still missing.
 */
export function mergePlan(from: TagLinks, into: TagLinks): Record<JunctionTable, number[]> {
  const add = emptyLinks();
  for (const { table } of TAG_JUNCTIONS) {
    const has = new Set(into[table]);
    add[table] = [...new Set(from[table])].filter((id) => !has.has(id));
  }
  return add;
}

/** "12 notes and 3 tasks" (only the tables that carry it, in the table order). */
export function linksSentence(links: TagLinks): string {
  const parts = TAG_JUNCTIONS
    .filter((j) => links[j.table].length > 0)
    .map((j) => `${links[j.table].length} ${links[j.table].length === 1 ? j.one : j.many}`);
  if (parts.length === 0) return 'nothing';
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The merge confirm's question, counts first. */
export function mergeQuestion(fromName: string, intoName: string, from: TagLinks): string {
  return linkCount(from) === 0
    ? `Delete “${fromName}”? Nothing carries it, so nothing moves to “${intoName}”.`
    : `Move ${linksSentence(from)} to “${intoName}” and delete “${fromName}”?`;
}
