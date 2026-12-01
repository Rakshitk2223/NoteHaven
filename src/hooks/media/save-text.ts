// The words for a save that didn't happen (pure; shared by every Media writer).
export const failedText = (offline: boolean): string => (offline ? 'Couldn’t save · you’re offline' : 'Couldn’t save · try again');
