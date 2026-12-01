// "Keep" for a link he checked and says is right, and the suspects list the
// Dashboard door reads (PURE apart from guarded localStorage; Vitest-covered).
//
// A Keep is for this title AND its current linked work: relink it elsewhere and
// a later doubt shows again. The wall writes the ids it judged suspect so the
// Dashboard's Media door (which never loads the source facts) can leave them out.

export interface KeepRow { id: number; source?: string | null; source_id?: string | null }

const KEEP_KEY = 'notehaven.linkKeeps:v1';
const SUSPECT_KEY = 'notehaven.linkSuspectIds:v1';

export const keepKey = (row: KeepRow): string => `${row.id}|${row.source ?? ''}:${row.source_id ?? ''}`;

function readSet(key: string): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
}
function writeList(key: string, list: string[]) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* blocked storage: this session still knows */ }
}

export const readKeeps = (): Set<string> => readSet(KEEP_KEY);
export function addKeep(row: KeepRow): Set<string> {
  const s = readKeeps();
  s.add(keepKey(row));
  writeList(KEEP_KEY, [...s]);
  return s;
}
export const isKeptIn = (keeps: ReadonlySet<string>, row: KeepRow): boolean => keeps.has(keepKey(row));

export function writeSuspectIds(ids: Iterable<number>): void { writeList(SUSPECT_KEY, [...ids].map(String)); }
export function readSuspectIds(): Set<number> {
  return new Set([...readSet(SUSPECT_KEY)].map(Number).filter(Number.isFinite));
}
