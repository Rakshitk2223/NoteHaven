import { describe, expect, it } from 'vitest';
import { emptyLinks, linkCount, linksSentence, mergePlan, mergeQuestion, TAG_JUNCTIONS } from '../tag-merge';

const links = (o: Partial<ReturnType<typeof emptyLinks>>) => ({ ...emptyLinks(), ...o });

describe('tag merge', () => {
  it('covers every tag junction table', () => {
    expect(TAG_JUNCTIONS.map((j) => j.table).sort()).toEqual(
      ['code_snippet_tags', 'media_tags', 'note_tags', 'prompt_tags', 'task_tags', 'work_project_tags']);
  });

  it('adds the target only where it is missing', () => {
    const plan = mergePlan(links({ note_tags: [1, 2, 3], task_tags: [9] }), links({ note_tags: [2], work_project_tags: [5] }));
    expect(plan.note_tags).toEqual([1, 3]);
    expect(plan.task_tags).toEqual([9]);
    expect(plan.work_project_tags).toEqual([]);
  });

  it('re-running after a half-done merge adds nothing twice', () => {
    const from = links({ note_tags: [1, 2] });
    expect(mergePlan(from, links({ note_tags: [1, 2] })).note_tags).toEqual([]);
  });

  it('asks with the counts first', () => {
    const from = links({ note_tags: Array.from({ length: 12 }, (_, i) => i), task_tags: [1, 2, 3] });
    expect(linkCount(from)).toBe(15);
    expect(mergeQuestion('wrok', 'work', from)).toBe('Move 12 notes and 3 tasks to “work” and delete “wrok”?');
    expect(linksSentence(links({ note_tags: [1], media_tags: [1], code_snippet_tags: [1] }))).toBe('1 note, 1 media title and 1 snippet');
    expect(mergeQuestion('old', 'new', emptyLinks())).toContain('Nothing carries it');
  });
});
