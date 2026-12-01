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

describe('Escape closes the sheet while a toast is up', async () => {
  const { closeOnEscapeOverToasts } = await import('@/components/media/wall/keep-open');
  const fakeDoc = (state: { toast: boolean; menu?: boolean; dialogs?: number }) => {
    let handler: ((e: KeyboardEvent) => void) | null = null;
    return {
      doc: {
        querySelector: (sel: string) => (sel.includes('Notifications') ? (state.toast ? {} : null) : sel.includes('listbox') ? (state.menu ? {} : null) : null),
        querySelectorAll: () => ({ length: state.dialogs ?? 1 }),
        addEventListener: (_: string, h: (e: KeyboardEvent) => void) => { handler = h; },
        removeEventListener: () => { handler = null; },
      } as unknown as Document,
      press: (key = 'Escape') => handler?.({ key } as KeyboardEvent),
    };
  };

  it('with a toast up, Escape closes the sheet', () => {
    let closed = 0;
    const d = fakeDoc({ toast: true });
    closeOnEscapeOverToasts(() => { closed += 1; }, d.doc);
    d.press();
    expect(closed).toBe(1);
    d.press('Enter');
    expect(closed).toBe(1);
  });

  it('no toast (Radix handles it), a menu open, or an inner dialog: left alone', () => {
    for (const s of [{ toast: false }, { toast: true, menu: true }, { toast: true, dialogs: 2 }]) {
      let closed = 0;
      const d = fakeDoc(s);
      closeOnEscapeOverToasts(() => { closed += 1; }, d.doc);
      d.press();
      expect(closed).toBe(0);
    }
  });
});
