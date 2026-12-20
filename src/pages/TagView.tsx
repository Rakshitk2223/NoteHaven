import type { ReactNode } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { FileText, CheckSquare, Play, MessageSquare, Code2, Briefcase, Tag as TagIcon, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageShell } from '@/components/PageShell';
import { ListRows, ListRow, ListSkeleton, LoadError } from '@/components/ListPage';
import { fetchUserTags, searchByTag, type TaggedItems, type Tag } from '@/lib/tags';
import { TagCleanup } from '@/components/TagCleanup';
import { useListQuery } from '@/hooks/use-list-query';
import { supabase } from '@/integrations/supabase/client';

/** The tag's row (for its colour) plus everything that carries it. */
async function loadTag(name: string): Promise<{ tag: Tag | null; items: TaggedItems }> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) throw new Error('Not authenticated');
  const [{ data: tag, error }, items] = await Promise.all([
    supabase.from('tags').select('*').eq('user_id', user.id).eq('name', name.toLowerCase()).maybeSingle(),
    searchByTag(name),
  ]);
  if (error) throw error;
  return { tag: (tag as Tag | null) ?? null, items };
}

function Section({ icon: Icon, title, count, children }: { icon: typeof FileText; title: string; count: number; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-3 flex items-center gap-2 text-h2 text-foreground">
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
        {title}
        <span className="text-caption tabular-nums text-muted-foreground">{count}</span>
      </h2>
      <ListRows label={title}>{children}</ListRows>
    </section>
  );
}

export default function TagView() {
  const { tagName = '' } = useParams<{ tagName: string }>();
  const navigate = useNavigate();
  const name = decodeURIComponent(tagName);

  // A failed load says so, with Retry: it used to report "Tag not found" on a network blip.
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['tags', 'view', name.toLowerCase()],
    queryFn: () => loadTag(name),
    enabled: !!name,
  });
  const items = data?.items;
  const total = items
    ? items.notes.length + items.tasks.length + items.media.length + items.prompts.length + items.snippets.length + items.workProjects.length
    : 0;
  // Every tag, for the rename clash check and the merge list (the ['tags'] cache /tags shares).
  const { data: allTags } = useListQuery<Tag>(['tags'], fetchUserTags);
  const cleanup = data?.tag ? <TagCleanup tag={data.tag} allTags={allTags} used={total > 0} /> : undefined;

  return (
    <PageShell
      title={`#${name || 'tag'}`}
      icon={TagIcon}
      maxWidth="5xl"
      subtitle={!isPending && total > 0 ? `${total} tagged ${total === 1 ? 'item' : 'items'}` : undefined}
      actions={cleanup}
      mobileActions={cleanup}
      hideSearch
    >
      {isPending ? (
        <ListSkeleton variant="rows" />
      ) : isError ? (
        <LoadError what="this tag" onRetry={() => void refetch()} />
      ) : !items || total === 0 ? (
        <EmptyState
          icon={TagIcon}
          title={data?.tag ? 'Nothing has this tag' : 'No tag by this name'}
          description={data?.tag ? 'Add it to a note, task or title and it shows here.' : undefined}
          action={<Button variant="outline" onClick={() => navigate('/tags')}>All tags</Button>}
        />
      ) : (
        <div className="space-y-8">
          {items.notes.length > 0 && (
            <Section icon={FileText} title="Notes" count={items.notes.length}>
              {items.notes.map((note) => (
                <ListRow key={note.id} onOpen={() => navigate(`/notes?note=${note.id}`)}
                  title={note.title || 'Untitled note'}
                  meta={`Updated ${format(new Date(note.updated_at), 'd MMM yyyy')}`} />
              ))}
            </Section>
          )}
          {items.tasks.length > 0 && (
            <Section icon={CheckSquare} title="Tasks" count={items.tasks.length}>
              {items.tasks.map((task) => (
                <ListRow key={task.id} onOpen={() => navigate(`/tasks?task=${task.id}`)}
                  title={<span className={task.is_completed ? 'text-muted-foreground line-through' : undefined}>{task.task_text}</span>}
                  meta={task.is_completed ? 'Done' : 'To do'}
                  muted={task.is_completed} />
              ))}
            </Section>
          )}
          {items.media.length > 0 && (
            <Section icon={Play} title="Media" count={items.media.length}>
              {items.media.map((media) => (
                <ListRow key={media.id} onOpen={() => navigate(`/media?media=${media.id}`)}
                  title={media.title}
                  meta={[media.type, media.status].filter(Boolean).join(' · ')} />
              ))}
            </Section>
          )}
          {items.prompts.length > 0 && (
            <Section icon={MessageSquare} title="Saved text" count={items.prompts.length}>
              {items.prompts.map((prompt) => (
                <ListRow key={prompt.id} onOpen={() => navigate(`/library?prompt=${prompt.id}`)}
                  title={prompt.title}
                  meta={prompt.is_favorited
                    ? <span className="inline-flex items-center gap-1"><Star className="h-3.5 w-3.5" aria-hidden />Favourite</span>
                    : undefined} />
              ))}
            </Section>
          )}
          {items.snippets.length > 0 && (
            <Section icon={Code2} title="Code snippets" count={items.snippets.length}>
              {items.snippets.map((snippet) => (
                <ListRow key={snippet.id} onOpen={() => navigate(`/library?tab=snippets&snippet=${snippet.id}`)}
                  title={snippet.title}
                  meta={snippet.filename || snippet.language || undefined} />
              ))}
            </Section>
          )}
          {items.workProjects.length > 0 && (
            <Section icon={Briefcase} title="Work projects" count={items.workProjects.length}>
              {items.workProjects.map((project) => (
                <ListRow key={project.id} onOpen={() => navigate(`/work?project=${project.id}`)}
                  title={project.name}
                  meta={project.helped.length > 0 ? `for ${project.helped.join(', ')}` : 'No one recorded'} />
              ))}
            </Section>
          )}
        </div>
      )}
    </PageShell>
  );
}
