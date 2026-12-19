import { Tag as TagIcon } from 'lucide-react';
import { TagCloud } from '@/components/TagCloud';
import { WidgetWrapper } from '../WidgetWrapper';
import type { Tag } from '@/lib/tags';
import type { WidgetProps } from '@/lib/dashboard';

interface TagsWidgetProps extends WidgetProps {
  tags: Tag[];
  onTagClick: (tag: Tag) => void;
}

export function TagsWidget({
  widget,
  tags,
  isLoading,
  onTagClick
}: TagsWidgetProps) {
  return (
    <WidgetWrapper
      widget={widget}
      isLoading={isLoading}
      isEmpty={tags.length === 0}
      empty={{ icon: TagIcon, title: 'No tags yet', description: 'Tags you add to notes, tasks and media show up here.' }}
    >
      <TagCloud
        tags={tags.slice(0, 12)}
        selectedTags={[]}
        onTagClick={(tag) => onTagClick(tag)}
        showCount={true}
        className="max-h-48"
      />
    </WidgetWrapper>
  );
}
