// A show's parts (seasons, cours, ONAs, specials, OVAs, movies) from AniList's
// own franchise links, not from names. Pure: no network, no Deno APIs, so
// Vitest covers it directly.
//
// Why links and not names: a later season is often its own title ("<show>:
// <subtitle>", or a different name altogether), so a name-prefix fold misses
// it and search shows it as a second, unrelated title.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

/**
 * The relation types that make two AniList anime entries parts of ONE show.
 * SPIN_OFF, ALTERNATIVE, CHARACTER, OTHER, ADAPTATION, SOURCE, COMPILATION and
 * CONTAINS do not: a spin-off is its own show, the rest aren't parts at all.
 */
export const FRANCHISE_RELATIONS = new Set(['SEQUEL', 'PREQUEL', 'SIDE_STORY', 'PARENT', 'SUMMARY']);

export interface RelEdge { type: string; id: string }

/** What a fold needs to know about one AniList entry beyond its candidate. */
export interface AniRel {
  /** Franchise links to other anime entries; empty = it has none. */
  edges: RelEdge[];
  /** Sortable start date (yyyymmdd); unknown sorts last. */
  start: number;
}

/** AniList `relations` → franchise links to other ANIME entries. */
export function franchiseEdges(m: Loose): RelEdge[] {
  const out: RelEdge[] = [];
  const seen = new Set<string>();
  for (const e of (m?.relations?.edges || []) as Loose[]) {
    const id = e?.node?.id;
    if (id == null || e?.node?.type !== 'ANIME' || !FRANCHISE_RELATIONS.has(e?.relationType)) continue;
    const k = `${e.relationType}:${id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ type: e.relationType, id: String(id) });
  }
  return out;
}

/** yyyymmdd from AniList's startDate; unknown parts sort last. */
export function startKey(sd: Loose): number {
  const y = Number(sd?.year);
  if (!Number.isInteger(y) || y < 1900) return Number.MAX_SAFE_INTEGER;
  const m = Number(sd?.month) || 0;
  const d = Number(sd?.day) || 0;
  return y * 10000 + m * 100 + d;
}

/**
 * Link-connected groups among `ids` (links to anything outside `ids` are
 * ignored). Groups and their members keep the order of `ids`.
 */
export function linkGroups(ids: string[], edges: Map<string, RelEdge[]>): string[][] {
  const inSet = new Set(ids);
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (const id of ids) {
    for (const e of edges.get(id) ?? []) {
      if (!inSet.has(e.id)) continue;
      const a = find(id), b = find(e.id);
      if (a !== b) parent.set(b, a);
    }
  }
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const r = find(id);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(id);
  }
  return [...groups.values()];
}

/**
 * True only when the group provably holds the whole franchise: every member's
 * links are known and none leads outside the group. Anything unknown → false,
 * so a count is never claimed from a partial view.
 */
export function isClosed(members: Iterable<string>, edges: Map<string, RelEdge[]>): boolean {
  const set = new Set(members);
  for (const id of set) {
    const es = edges.get(id);
    if (!es) return false;
    if (es.some((e) => !set.has(e.id))) return false;
  }
  return set.size > 0;
}

/**
 * Everything reachable from `root` through franchise links, among the entries
 * whose links are known; an entry whose links aren't known yet is reached but
 * not walked past (it is the frontier).
 */
export function reachable(root: string, edges: Map<string, RelEdge[]>): { members: string[]; frontier: string[] } {
  const seen = new Set([root]);
  const order = [root];
  const frontier: string[] = [];
  for (let i = 0; i < order.length; i++) {
    const es = edges.get(order[i]);
    if (!es) { frontier.push(order[i]); continue; }
    for (const e of es) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      order.push(e.id);
    }
  }
  return { members: order, frontier };
}
