import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Unit tests for the pure logic in src/lib (and the edge function's pure
// helpers). Separate from vite.config.ts so the PWA/dev plugins stay out.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.test.ts', 'supabase/functions/**/*.test.ts'],
    environment: 'node',
    // The same Web Locks on Node 20 (CI, .nvmrc) as on Node 24: see the file.
    setupFiles: ['src/test/web-locks.ts'],
  },
});
