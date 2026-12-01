// A tap on a toast (its Undo included) is not an "outside click" for an open
// sheet: the sheet stays open. Spread onto DialogContent.
const inToast = (t: EventTarget | null): boolean =>
  !!(t as Element | null)?.closest?.('[aria-label^="Notifications"], [data-radix-toast-viewport], [role="status"][data-state]');

export const keepOpenOnToast = {
  onInteractOutside: (e: { target: EventTarget | null; preventDefault: () => void }) => {
    if (inToast(e.target)) e.preventDefault();
  },
};

/**
 * Escape closes the sheet even while a toast is up. A toast is the top Radix layer,
 * so the sheet never hears Escape then; this does it (never when a menu, a list or
 * an inner dialog is open above the sheet: Escape is theirs). Returns the cleanup.
 */
const TOAST_OPEN = '[aria-label^="Notifications"] [data-state="open"], [data-radix-toast-viewport] [data-state="open"]';

export function closeOnEscapeOverToasts(onClose: () => void, doc: Document = document): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (!doc.querySelector(TOAST_OPEN)) return; // no toast: the sheet handles Escape itself
    if (doc.querySelector('[role="listbox"], [role="menu"]')) return;
    if (doc.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]').length > 1) return;
    onClose();
  };
  doc.addEventListener('keydown', onKey);
  return () => doc.removeEventListener('keydown', onKey);
}

/** Exported for tests. */
export const isInToast = inToast;
