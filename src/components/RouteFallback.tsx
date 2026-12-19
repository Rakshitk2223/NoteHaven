/**
 * RouteFallback — shown while a lazily-loaded route chunk is fetched. A thin
 * progress line at the top that only appears if the wait passes ~150 ms, so a
 * quick route switch shows nothing at all (docs/UI-RULES.md §9: never a
 * full-screen logo).
 */
export function RouteFallback() {
  return (
    <div className="relative z-10 min-h-screen" role="status" aria-live="polite">
      <div className="fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden opacity-0 animate-[fadeInRoute_120ms_ease-out_150ms_forwards]">
        <div className="h-full w-1/3 loading-shimmer bg-primary/60" />
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}

export default RouteFallback;
