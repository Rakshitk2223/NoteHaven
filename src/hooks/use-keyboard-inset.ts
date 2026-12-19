import { useEffect, useState } from 'react';

/**
 * How many px of the layout viewport the on-screen keyboard covers (0 when it's down).
 * iOS Safari doesn't shrink the layout for the keyboard, so a bar meant to sit above
 * the keyboard is placed with `bottom: inset` from the visual viewport.
 */
export function useKeyboardInset(enabled = true): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!enabled || !vv) { setInset(0); return; }
    const update = () => {
      const covered = window.innerHeight - vv.height - vv.offsetTop;
      // Under ~80 px is browser chrome resizing, not a keyboard.
      setInset(covered > 80 ? Math.round(covered) : 0);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [enabled]);
  return inset;
}
