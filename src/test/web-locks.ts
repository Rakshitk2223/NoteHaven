// Vitest setup: the same Web Locks on every Node. Node 24 has navigator.locks,
// Node 20 (.nvmrc and CI) has none, and the update pass / resolver behave
// differently without it (they run unlocked). This small in-memory stand-in
// gives every runtime the subset they use, so single-flight is tested the same
// everywhere: exclusive locks by name, { ifAvailable } (callback gets null when
// held), { steal } (the holder's request rejects with AbortError), and a queue.
type Holder = { release: () => void; abort: (e: Error) => void };

function installWebLocks() {
  const held = new Map<string, Holder>();
  const queues = new Map<string, Array<() => void>>();
  const next = (name: string) => { const q = queues.get(name); const go = q?.shift(); if (go) go(); else held.delete(name); };

  const request = (name: string, a: unknown, b?: unknown): Promise<unknown> => {
    const opts = (typeof a === 'function' ? {} : a ?? {}) as { ifAvailable?: boolean; steal?: boolean };
    const cb = (typeof a === 'function' ? a : b) as (lock: { name: string } | null) => unknown;
    const run = (onAbort: (h: Holder) => void) => new Promise<unknown>((resolve, reject) => {
      let done = false;
      const holder: Holder = {
        release: () => { if (!done) { done = true; next(name); } },
        abort: (e) => { if (!done) { done = true; reject(e); } },
      };
      onAbort(holder);
      held.set(name, holder);
      Promise.resolve().then(() => cb({ name })).then(
        (v) => { holder.release(); resolve(v); },
        (e) => { holder.release(); reject(e); },
      );
    });
    if (opts.steal) {
      const prev = held.get(name);
      if (prev) { held.delete(name); prev.abort(Object.assign(new Error('Lock broken by another request with the steal option.'), { name: 'AbortError' })); }
      return run(() => {});
    }
    if (held.has(name)) {
      if (opts.ifAvailable) return Promise.resolve().then(() => cb(null));
      return new Promise((resolve, reject) => {
        const q = queues.get(name) ?? [];
        q.push(() => { run(() => {}).then(resolve, reject); });
        queues.set(name, q);
      });
    }
    return run(() => {});
  };

  const nav = (globalThis as unknown as { navigator?: Record<string, unknown> }).navigator;
  if (nav) {
    Object.defineProperty(nav, 'locks', { configurable: true, value: { request } });
  } else {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: { onLine: true, locks: { request } } });
  }
}

if (!(globalThis as { navigator?: { locks?: unknown } }).navigator?.locks) installWebLocks();
