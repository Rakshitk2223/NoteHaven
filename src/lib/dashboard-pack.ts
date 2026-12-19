// Lays the dashboard's widgets out on a two-column grid with no holes. Pure: no
// Supabase import, so it has a test of its own.
//
// He picks a width per widget; four widths (¼ ½ ¾ full) on a four-column grid
// left gaps beside short rows that read as random placement. Now there are two:
// narrow (one column: ¼ ½ ¾) and wide (both: Full only, for widgets that need it). A narrow widget left alone in its row
// pulls the next narrow one up beside it; with none left, it widens to fill.

export type PackSize = 'quarter' | 'half' | 'three-quarters' | 'full';

export const isWideSize = (size: PackSize) => size === 'full';

export interface Packed<T> {
  item: T;
  wide: boolean;
}

export function packTwoColumns<T extends { size: PackSize }>(items: T[]): Packed<T>[] {
  const queue: Packed<T>[] = items.map((item) => ({ item, wide: isWideSize(item.size) }));
  const out: Packed<T>[] = [];
  let open = false; // the last row holds one narrow widget so far
  while (queue.length) {
    let next = queue.shift()!;
    if (next.wide && open) {
      const k = queue.findIndex((q) => !q.wide);
      if (k >= 0) {
        // Move the next narrow widget up beside the lone one; the wide one waits a row.
        queue.unshift(next);
        next = queue.splice(k + 1, 1)[0];
      } else {
        out[out.length - 1].wide = true;
        open = false;
      }
    }
    out.push(next);
    if (!next.wide) open = !open;
  }
  if (open) out[out.length - 1].wide = true;
  return out;
}
