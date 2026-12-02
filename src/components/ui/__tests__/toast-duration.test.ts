import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { toastDuration, UNDO_TOAST_MS } from '@/components/ui/toast-duration';

const action = (altText: string) => createElement('button', { altText } as never);

describe('toastDuration: an Undo toast stays 8 s', () => {
  it('any action whose altText starts with Undo', () => {
    expect(toastDuration(action('Undo'))).toBe(UNDO_TOAST_MS);
    expect(toastDuration(action('Undo cover change'))).toBe(8000);
  });
  it('other toasts keep the default; an explicit duration always wins', () => {
    expect(toastDuration(action('Retry'))).toBeUndefined();
    expect(toastDuration(undefined)).toBeUndefined();
    expect(toastDuration(action('Undo'), 3000)).toBe(3000);
  });
});
