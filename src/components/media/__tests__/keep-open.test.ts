import { describe, expect, it } from 'vitest';
import { isInToast, keepOpenOnToast } from '@/components/media/wall/keep-open';

// A stand-in for a DOM element: closest() answers whether a selector matches an ancestor.
const el = (inside: boolean) => ({ closest: (sel: string) => (inside && sel.includes('Notifications') ? {} : null) });

describe('a tap on a toast is not an outside click', () => {
  it('inside the toast region: the sheet stays open (default prevented)', () => {
    let prevented = false;
    keepOpenOnToast.onInteractOutside({ target: el(true) as never, preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(true);
  });
  it('anywhere else: the sheet closes as usual', () => {
    let prevented = false;
    keepOpenOnToast.onInteractOutside({ target: el(false) as never, preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(false);
    expect(isInToast(null)).toBe(false);
  });
});
