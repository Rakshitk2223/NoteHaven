import { describe, it, expect } from 'vitest';
import { parseTopMemo, widthClass } from '@/components/media/wall/top-reserve';

describe('wall top reserve', () => {
  it('keeps only sane heights for the width asked', () => {
    expect(parseTopMemo({ lg: { hero: 330.4, row: 268 }, xs: { hero: 140 } }, 'lg')).toEqual({ hero: 330 }); // the retired row is ignored
    expect(parseTopMemo({ lg: { hero: 330 } }, 'xs')).toEqual({});
    expect(parseTopMemo({ lg: { hero: -1, row: 99999 } }, 'lg')).toEqual({});
    expect(parseTopMemo({ lg: { hero: '330' } }, 'lg')).toEqual({});
    expect(parseTopMemo(null, 'lg')).toEqual({});
  });
  it('width classes follow the layout breakpoints', () => {
    expect([widthClass(390), widthClass(700), widthClass(1440)]).toEqual(['xs', 'sm', 'lg']);
  });
});
