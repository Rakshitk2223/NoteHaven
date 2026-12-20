import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { startAppUpdates } from './lib/app-update'

// Keep the installed app current: update checks + a reload that never drops unsaved work.
startAppUpdates();

// DEV only (folded out of production builds): the one-time link review / cover move runner,
// driven from the console as window.__nhRunner (src/dev/link-review.ts).
if (import.meta.env.DEV) {
  void import('./dev/link-review').then((m) => { (window as unknown as { __nhRunner: typeof m }).__nhRunner = m; });
}

createRoot(document.getElementById("root")!).render(<App />);
