// A show's parts for the title sheet: the linked entry's stored walk
// (media_source_meta.parts, migration 32), else its structure show's seasons.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { parseParts } from '@/lib/show-parts';
import type { PartProgressMap } from '@/lib/media-progress-write';
import type { MediaItem } from '@/components/media/types';

export type ShowItem = MediaItem & {
  part_progress?: PartProgressMap | null;
  linked_at?: string | null;
};


/** The show's parts: the linked entry's stored walk, else its structure show's seasons. */
export function useShowParts(item: ShowItem | null) {
  return useQuery({
    queryKey: ['showParts', item?.source, item?.source_id, item?.structure_source, item?.structure_id],
    enabled: !!item && item.link_status === 'linked' && !!item.source && !!item.source_id,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const read = async (source: string, id: string) => {
        const { data, error } = await supabase.from('media_source_meta').select('parts, parts_complete').eq('source', source).eq('source_id', id).maybeSingle();
        if (error) return null; // migration 32 not pasted, or no row yet: no parts view
        return data as { parts: unknown; parts_complete: boolean | null } | null;
      };
      let m = await read(item!.source!, item!.source_id!);
      if (!parseParts(m?.parts).length && item!.structure_source && item!.structure_id) m = await read(item!.structure_source, item!.structure_id);
      return { parts: parseParts(m?.parts), complete: m?.parts_complete !== false };
    },
  });
}

