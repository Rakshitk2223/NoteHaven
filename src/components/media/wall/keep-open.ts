// A tap on a toast (its Undo included) is not an "outside click" for an open
// sheet: the sheet stays open. Spread onto DialogContent.
const inToast = (t: EventTarget | null): boolean =>
  !!(t as Element | null)?.closest?.('[aria-label^="Notifications"], [data-radix-toast-viewport], [role="status"][data-state]');

export const keepOpenOnToast = {
  onInteractOutside: (e: { target: EventTarget | null; preventDefault: () => void }) => {
    if (inToast(e.target)) e.preventDefault();
  },
};

/** Exported for tests. */
export const isInToast = inToast;
