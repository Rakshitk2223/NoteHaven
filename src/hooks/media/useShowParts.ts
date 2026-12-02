// A show's parts for the title sheet: the linked entry's stored walk
// (media_source_meta.parts, migration 32), else its structure show's seasons.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { chooseParts, parseParts } from '@/lib/show-parts';
import { findPartsOf } from '@/lib/media-add';
import type { PartProgressMap } from '@/lib/media-progress-write';
import type { MediaItem } from '@/components/media/types';

export type ShowItem = MediaItem & {
  part_progress?: PartProgressMap | null;
  linked_at?: string | null;
};


/** The show's parts, by show-parts chooseParts: the stored walk, the add-time parts, or (linked elsewhere) the structure's seasons. */
/** Same as the update pass's tier (media-update UPDATE_MAX_AGE_MS, not imported: it stays off the cold load). */
export const PARTS_FRESH_MS = 6 * 60 * 60 * 1000;

export function useShowParts(item: ShowItem | null) {
  return useQuery({
    queryKey: ['showParts', item?.source, item?.source_id, item?.structure_source, item?.structure_id],
    enabled: !!item && item.link_status === 'linked' && !!item.source && !!item.source_id,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const read = async (source: string, id: string) => {
        const { data, error } = await supabase.from('media_source_meta').select('parts, parts_complete, fetched_at').eq('source', source).eq('source_id', id).maybeSingle();
        if (error) return null; // migration 32 not pasted, or no row yet: no parts view
        return data as { parts: unknown; parts_complete: boolean | null; fetched_at: string | null } | null;
      };
      const p = await read(item!.source!, item!.source_id!);
      const primary = p ? { parts: parseParts(p.parts), complete: p.parts_complete !== false } : null;
      // TMDB's season list only for a title linked elsewhere (AniList and TMDB can disagree on a show's shape).
      const st = !primary?.parts.length && item!.source !== 'anilist' && item!.structure_source && item!.structure_id
        ? await read(item!.structure_source, item!.structure_id) : null;
      const choice = chooseParts({
        linkedSource: item!.source,
        primary,
        cached: parseParts(findPartsOf(item!.id)),
        structure: st ? { parts: parseParts(st.parts), complete: st.parts_complete !== false } : null,
      });
      // When the source row was last fetched: a walk is not rerun on open within PARTS_FRESH_MS of it.
      const checkedAt = Date.parse(p?.fetched_at ?? '') || null;
      return { parts: choice.parts, complete: choice.complete, checkedAt };
    },
  });
}

