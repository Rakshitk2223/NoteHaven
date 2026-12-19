// The space the hero took last time, per device and width (localStorage, guarded).
// The wall reserves it from first paint, so the library doesn't drop when it mounts
// above it. PURE apart from the guarded storage calls. (An old copy's `row`, from the
// retired New for you row, is ignored.)

export type TopBlock = 'hero';
/** Height in px per block; a missing block = it wasn't shown last time. */
export type TopMemo = Partial<Record<TopBlock, number>>;

const KEY = 'notehaven.wallTop:v1';
const MAX_PX = 1200;

/** The width class the heights belong to (the layout changes at 640 and 1024). */
export const widthClass = (w: number): 'xs' | 'sm' | 'lg' => (w >= 1024 ? 'lg' : w >= 640 ? 'sm' : 'xs');

/** Only sane numbers survive (a hand-edited or old value never reserves a screenful). */
export function parseTopMemo(raw: unknown, width: string): TopMemo {
  const all = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const v = all[width] && typeof all[width] === 'object' ? (all[width] as Record<string, unknown>) : {};
  const out: TopMemo = {};
  for (const k of ['hero'] as const) {
    const n = v[k];
    if (typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= MAX_PX) out[k] = Math.round(n);
  }
  return out;
}

export function readTopMemo(width: string): TopMemo {
  try { return parseTopMemo(JSON.parse(localStorage.getItem(KEY) ?? 'null'), width); } catch { return {}; }
}

/** Remember one block's height (null = not shown). Writes only when it changed. */
export function rememberTop(width: string, block: TopBlock, px: number | null): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {};
    const cur = parseTopMemo(all, width);
    const next = px && px > 0 ? Math.round(px) : undefined;
    if (cur[block] === next) return;
    const v = { ...cur };
    if (next) v[block] = next; else delete v[block];
    localStorage.setItem(KEY, JSON.stringify({ ...all, [width]: v }));
  } catch { /* blocked storage: it just doesn't reserve next time */ }
}
