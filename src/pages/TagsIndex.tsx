import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag as TagIcon } from 'lucide-react';
import { PageShell } from '@/components/PageShell';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { TagBadge } from '@/components/TagBadge';
import { ListToolbar, NoMatches, LoadError } from '@/components/ListPage';
import { useListQuery } from '@/hooks/use-list-query';
import { fetchUserTags, type Tag } from '@/lib/tags';

/**
 * Every tag, with how often it's used; each opens /tags/:tagName (notes, tasks, media,
 * prompts, snippets and work). Shares the ['tags'] cache with Library and Work.
 */
export default function TagsIndex() {
  const { data: tags, isPending: loading, isError, refetch } = useListQuery<Tag>(['tags'], fetchUserTags);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? tags.filter((t) => t.name.toLowerCase().includes(q)) : tags;
    return [...list].sort((a, b) =>
      (b.usage_count ?? 0) - (a.usage_count ?? 0) || a.name.localeCompare(b.name));
  }, [tags, query]);

  const used = filtered.filter((t) => (t.usage_count ?? 0) > 0);
  const unused = filtered.filter((t) => (t.usage_count ?? 0) === 0);

  const section = (id: string, label: string, list: Tag[], hint?: string) => (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="text-label text-muted-foreground">
        {label} <span className="tabular-nums">{list.length}</span>{hint && <span> · {hint}</span>}
      </h2>
      <ul className="flex flex-wrap gap-2">
        {list.map((tag) => (
          <li key={tag.id}>
            <Link
              to={`/tags/${encodeURIComponent(tag.name)}`}
              aria-label={`${tag.name}, used ${tag.usage_count ?? 0} times`}
              className="flex min-h-[40px] items-center gap-2 rounded-sm border border-border bg-card px-3 transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:min-h-[44px]"
            >
              <TagBadge tag={tag} size="sm" clickable={false} />
              <span className="text-caption tabular-nums text-muted-foreground">{tag.usage_count ?? 0}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <PageShell
      title="Tags"
      icon={TagIcon}
      subtitle={tags.length > 0 ? `${tags.length} ${tags.length === 1 ? 'tag' : 'tags'} across notes, tasks, media, the library and work` : undefined}
      maxWidth="5xl"
      hideSearch
    >
      <div className="space-y-6">
        {tags.length > 0 && <ListToolbar search={query} onSearch={setQuery} searchLabel="Search tags" />}

        {loading ? (
          <div className="flex flex-wrap gap-2" aria-hidden>
            {Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} className="h-[40px] w-28 rounded-sm" />)}
          </div>
        ) : isError ? (
          <LoadError what="your tags" onRetry={() => void refetch()} />
        ) : tags.length === 0 ? (
          <EmptyState
            icon={TagIcon}
            title="No tags yet"
            description="Tag a note, task, media title, prompt, snippet or work project and it shows up here."
          />
        ) : filtered.length === 0 ? (
          <NoMatches noun="tags" onClear={() => setQuery('')}>No tags match “{query.trim()}”.</NoMatches>
        ) : (
          <div className="space-y-6">
            {used.length > 0 && section('tags-used', 'In use', used)}
            {unused.length > 0 && section('tags-unused', 'Unused', unused, 'not on anything')}
          </div>
        )}
      </div>
    </PageShell>
  );
}
