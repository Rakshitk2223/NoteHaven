/**
 * Steps as cook mode and the detail sheet show them. Pure: no Supabase import.
 *
 * Imported recipes often number their own lines ("1 Preheat…", "STEP 2", "3. Add…"), and the app
 * numbers them again, so the list read "1 1 Preheat". When a recipe's first line is numbered 1,
 * a leading number that matches the running count is dropped, and a line that is only a marker
 * ("STEP 4" on its own line) is a heading, not a step. Anything else is left exactly as typed:
 * "10 minutes later, stir" at step 3 keeps its 10, and "1.5 cups" is not a marker.
 */
const MARKER = /^(?:step\s*)?(\d{1,3})(?:\s*[.):\-–](?=\s|$)\s*|\s+|$)/i;

export function cookSteps(lines: string[]): string[] {
  const first = lines[0]?.match(MARKER);
  if (!first || Number(first[1]) !== 1) return lines;
  const out: string[] = [];
  for (const line of lines) {
    const m = line.match(MARKER);
    if (m && Number(m[1]) === out.length + 1) {
      const rest = line.slice(m[0].length).trim();
      if (rest) out.push(rest);
      continue;
    }
    out.push(line);
  }
  return out;
}
