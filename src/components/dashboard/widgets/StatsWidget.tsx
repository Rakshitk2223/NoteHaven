import { Link } from 'react-router-dom';
import { Check, FileText, Library, Play } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import type { WidgetProps } from '@/lib/dashboard';

interface StatsData {
  prompts: number;
  media: number;
  tasks: number;
  completedTasks: number;
  notes: number;
}

interface StatsWidgetProps extends WidgetProps {
  data?: StatsData;
}

export function StatsWidget({ data, isLoading }: StatsWidgetProps) {
  if (isLoading || !data) {
    return (
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="zen-card space-y-2 p-4">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-8 w-12" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
    );
  }

  const completionRate = data.tasks > 0 ? Math.round((data.completedTasks / data.tasks) * 100) : 0;

  const statItems = [
    { title: 'Saved text', value: data.prompts, description: 'In Library', icon: Library, link: '/library' },
    { title: 'Media', value: data.media, description: 'Titles you track', icon: Play, link: '/media' },
    { title: 'Open tasks', value: data.tasks - data.completedTasks, description: `${completionRate}% done`, icon: Check, link: '/tasks' },
    { title: 'Notes', value: data.notes, description: 'In Notes', icon: FileText, link: '/notes' },
  ];

  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {statItems.map((item) => (
        // Link, not <a href>: a plain anchor reloaded the whole app.
        <Link
          key={item.title}
          to={item.link}
          className="zen-card block p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <p className="flex items-center gap-2 text-label text-muted-foreground">
            <item.icon className="h-4 w-4" aria-hidden />
            {item.title}
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-foreground">{item.value}</p>
          <p className="mt-1 text-caption text-muted-foreground">{item.description}</p>
        </Link>
      ))}
    </div>
  );
}
