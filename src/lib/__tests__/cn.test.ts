import { describe, it, expect } from 'vitest';
import { cn } from '@/lib/utils';

describe('cn', () => {
  it('keeps a type token next to a text colour', () => {
    expect(cn('text-h1', 'text-foreground')).toBe('text-h1 text-foreground');
    expect(cn('text-caption', 'text-muted-foreground')).toBe('text-caption text-muted-foreground');
    expect(cn('text-display text-primary')).toBe('text-display text-primary');
  });
  it('treats a type token as a font size, so the last size wins', () => {
    expect(cn('text-sm', 'text-h2')).toBe('text-h2');
    expect(cn('text-label', 'text-base')).toBe('text-base');
  });
});
