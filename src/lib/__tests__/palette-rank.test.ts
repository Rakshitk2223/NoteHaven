import { describe, expect, it } from 'vitest';
import { rankItems, scoreItem } from '@/lib/palette-rank';

const pages = [
  { title: 'Work', keywords: 'office projects helped colleagues appraisal' },
  { title: 'Recipes', keywords: 'cooking food meals cookbook' },
  { title: 'Notes' },
  { title: 'Tasks', keywords: 'todo' },
];

describe('palette ranking', () => {
  it('drops scattered-letter junk ("solo" is not Work or Recipes)', () => {
    expect(rankItems('solo', pages)).toEqual([]);
  });

  it('ranks exact, then prefix, then word-prefix, then substring, then keywords', () => {
    const items = [
      { title: 'Deploy notes' },        // word prefix
      { title: 'Footnotes' },           // substring
      { title: 'Notes' },               // exact
      { title: 'Notes from standup' },  // prefix
      { title: 'Wiki', keywords: 'notes' }, // keyword
    ];
    expect(rankItems('notes', items).map(i => i.title)).toEqual([
      'Notes', 'Notes from standup', 'Deploy notes', 'Footnotes', 'Wiki',
    ]);
  });

  it('matches every query word at a word start', () => {
    expect(scoreItem('dev api', { title: 'run backend dev:api' })).toBe(700);
    expect(scoreItem('run back', { title: 'run backend' })).toBeGreaterThan(700); // prefix
  });

  it('finds a command by its project name through keywords', () => {
    const cmds = [
      { title: 'restart container', keywords: 'financeDB az containerapp revision restart' },
      { title: 'tail 300', keywords: 'Indebot az containerapp logs' },
    ];
    expect(rankItems('indebot', cmds).map(c => c.title)).toEqual(['tail 300']);
  });

  it('finds "project title" across the title and the keywords, above a keyword-only match', () => {
    const items = [
      { title: 'tail 300', keywords: 'Indemom az containerapp logs show' },
      { title: 'logs - backend', keywords: 'Indemom' },
      { title: 'logs', keywords: 'Indebot' },
    ];
    expect(scoreItem('indemom logs', items[1])).toBe(400);
    expect(scoreItem('indemom', { title: 'logs', keywords: 'Indemom' })).toBe(300); // one word stays keyword-only
    expect(rankItems('indemom logs', items).map(i => i.title)).toEqual(['logs - backend', 'tail 300']);
  });

  it('allows a compact typo-ish subsequence on the title only', () => {
    expect(scoreItem('ldgr', { title: 'Money Ledger' })).toBe(100);
    expect(scoreItem('ldgr', { title: 'Lists', keywords: 'ledger' })).toBeNull();
    expect(scoreItem('tail', { title: 'Tax filing' })).toBeNull(); // too spread out
  });

  it('keeps input order for ties and respects the limit', () => {
    const items = [{ title: 'run a' }, { title: 'run b' }, { title: 'run c' }];
    expect(rankItems('run', items, 2).map(i => i.title)).toEqual(['run a', 'run b']);
  });

  it('an empty query scores everything 0 (show all)', () => {
    expect(rankItems('', pages)).toHaveLength(pages.length);
  });
});
