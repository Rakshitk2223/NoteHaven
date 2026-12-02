// How long a toast stays (PURE: Vitest-covered). A toast that carries an Undo
// stays 8 s: the default 5 s is tight after a save that took 3 s. An explicit
// duration always wins; every other toast keeps Radix's default.
import { isValidElement, type ReactNode } from 'react';

export const UNDO_TOAST_MS = 8000;

export function toastDuration(action: ReactNode, duration?: number): number | undefined {
  if (duration !== undefined) return duration;
  const alt = isValidElement(action) ? (action.props as { altText?: unknown }).altText : undefined;
  return typeof alt === 'string' && /^undo\b/i.test(alt.trim()) ? UNDO_TOAST_MS : undefined;
}
