import { describe, expect, it } from 'vitest';
import { groupByProject, mergeProjectItems, projectForCategory } from '../project-items';

const folders = [
  { id: 1, name: 'billing-api' },
  { id: 2, name: 'Web App' },
  { id: 3, name: 'empty-one' },
];

const commands = [
  { id: 10, folder_id: 1, label: 'Tail logs', command: 'az logs --follow', updated_at: '2026-12-18T10:00:00Z' },
  { id: 11, folder_id: null, label: 'Loose', command: 'echo hi', updated_at: '2026-12-19T10:00:00Z' },
  { id: 12, folder_id: 2, label: 'Start', command: 'npm run dev', updated_at: '2026-12-10T10:00:00Z', is_pinned: true },
];

const prompts = [
  { id: 20, title: 'Staging DB URL', prompt_text: 'postgres://x', category: ' Billing-API ', created_at: '2026-12-19T09:00:00Z' },
  { id: 21, title: null, prompt_text: 'Release note template\nline two', category: 'web app', created_at: null },
  { id: 22, title: 'Unrelated', prompt_text: 'text', category: 'Writing', created_at: '2026-12-19T11:00:00Z' },
  { id: 23, title: 'No category', prompt_text: 'text', category: null },
];

describe('projectForCategory', () => {
  it('matches by name, ignoring case and outer spaces', () => {
    expect(projectForCategory(' BILLING-api', folders)?.id).toBe(1);
    expect(projectForCategory('Writing', folders)).toBeNull();
    expect(projectForCategory('', folders)).toBeNull();
    expect(projectForCategory(null, folders)).toBeNull();
  });
});

describe('mergeProjectItems', () => {
  const items = mergeProjectItems(commands, prompts, folders);

  it('keeps project commands and same-named prompts only', () => {
    expect(items.map((i) => `${i.kind}:${i.id}`).sort()).toEqual(['command:10', 'command:12', 'text:20', 'text:21']);
  });

  it('sorts newest first with undated items last', () => {
    expect(items.map((i) => i.id)).toEqual([20, 10, 12, 21]);
  });

  it('falls back to the first line when a prompt has no title', () => {
    expect(items.find((i) => i.id === 21)?.title).toBe('Release note template');
  });

  it('carries the project and flags', () => {
    const start = items.find((i) => i.id === 12)!;
    expect(start.projectName).toBe('Web App');
    expect(start.pinned).toBe(true);
  });
});

describe('groupByProject', () => {
  it('groups in first-seen order and leaves empty projects out', () => {
    const groups = groupByProject(mergeProjectItems(commands, prompts, folders));
    expect(groups.map((g) => [g.projectName, g.items.length])).toEqual([
      ['billing-api', 2],
      ['Web App', 2],
    ]);
  });
});
