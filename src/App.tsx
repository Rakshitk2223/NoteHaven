import { Toaster } from "@/components/ui/toaster";
import { toast } from "@/components/ui/use-toast";
import { consumeUpdatedFlag, onRouteChange } from "@/lib/app-update";
import { useEffect, lazy, Suspense, useSyncExternalStore } from 'react';
import { MotionConfig } from "framer-motion";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { clearPersistedQueries, PERSIST_MAX_AGE_MS, PERSIST_SHAPE, refreshRestoredQueries, shouldPersistQuery, wallPersister } from "@/lib/query-persist";
import { clearFindDeviceCache } from "@/lib/find-device-cache";
import { BrowserRouter, Navigate, Routes, Route, useLocation } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import { SidebarProvider } from "@/contexts/SidebarContext";
import { PreferencesProvider, usePreferences } from "@/hooks/usePreferences";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getCurrentTheme, applyTheme } from "@/lib/themes";
import { getStoredMode, resolveMode, getCachedPrefs, applyPreferencesToDOM } from "@/lib/preferences";
import { supabase } from "@/integrations/supabase/client";
import { AuroraBackdrop } from "@/components/AuroraBackdrop";
import { RouteFallback } from "@/components/RouteFallback";
import { prefetchWhenIdle, setPrefetchClient, warmRouteData } from "@/lib/route-prefetch";
import { CommandPalette } from "@/components/CommandPalette";

// Auth/landing routes load eagerly (tiny, first paint). Everything behind auth
// — including the heavy editors/charts/grid pages — is lazy-loaded so it stays
// out of the initial download.
import Index from "./pages/Index";
import Login from "./pages/Login";
import SignUp from "./pages/SignUp";
import CheckEmail from "./pages/CheckEmail";
import ResetPassword from "./pages/ResetPassword";
import NotFound from "./pages/NotFound";

// Route chunks still loading. A route switch keeps the old page up while the new
// chunk loads (Suspense sits outside the keyed div below), so without this a tap
// on a not-yet-loaded page looked dead. React.lazy calls each factory once.
const loadingChunks = new Set<number>();
const chunkListeners = new Set<() => void>();
let chunkSeq = 0;
const notifyChunks = () => chunkListeners.forEach((l) => l());
function tracked<T>(load: () => Promise<T>): () => Promise<T> {
  return () => {
    const id = ++chunkSeq;
    loadingChunks.add(id);
    notifyChunks();
    const p = load();
    p.then(() => undefined, () => undefined).finally(() => { loadingChunks.delete(id); notifyChunks(); });
    return p;
  };
}
const subscribeChunks = (l: () => void) => { chunkListeners.add(l); return () => { chunkListeners.delete(l); }; };
const anyChunkLoading = () => loadingChunks.size > 0;

/** The RouteFallback bar over the current page while a route chunk loads (it appears after ~150 ms). */
const RouteProgress = () => {
  const loading = useSyncExternalStore(subscribeChunks, anyChunkLoading);
  return loading ? <div className="pointer-events-none fixed inset-0 z-50"><RouteFallback /></div> : null;
};

const Dashboard = lazy(tracked(() => import("./pages/Dashboard")));
const Library = lazy(tracked(() => import("./pages/Library")));
// /media is the poster wall. The old page (/media/classic) was retired on 2026-12-02; its address redirects.
const MediaNext = lazy(tracked(() => import("./pages/MediaNext")));
const Tasks = lazy(tracked(() => import("./pages/Tasks")));
const Notes = lazy(tracked(() => import("./pages/Notes")));
const Settings = lazy(tracked(() => import("./pages/Settings")));
const Birthdays = lazy(tracked(() => import("./pages/Birthdays")));
const SharedNote = lazy(tracked(() => import("./pages/SharedNote")));
const TagView = lazy(tracked(() => import("./pages/TagView")));
const TagsIndex = lazy(tracked(() => import("./pages/TagsIndex")));
const MoneyLedger = lazy(tracked(() => import("./pages/MoneyLedger")));
const Subscriptions = lazy(tracked(() => import("./pages/Subscriptions")));
const Calendar = lazy(tracked(() => import("./pages/Calendar")));
const Vault = lazy(tracked(() => import("./pages/Vault")));
const BucketList = lazy(tracked(() => import("./pages/BucketList")));
const Wishlist = lazy(tracked(() => import("./pages/Wishlist")));
const Recipes = lazy(tracked(() => import("./pages/Recipes")));
const Work = lazy(tracked(() => import("./pages/Work")));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,      // 5 min — data stays fresh across navigations
      gcTime: 30 * 60 * 1000,        // 30 min — cache survives for instant back-nav
      refetchOnWindowFocus: false,   // no jarring refetch when tabbing back
      retry: 1,
    },
  },
});
setPrefetchClient(queryClient);

// Signing out must drop every cached query. Query keys carry no user id, so the
// next account to sign in on this browser was served the previous account's
// prompts, snippets, commands and media straight from cache (audit F-X02).
// SIGNED_OUT also arrives when another tab signs out.
const QueryCacheAuthReset = () => {
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') { queryClient.clear(); void clearPersistedQueries(); void clearFindDeviceCache(); }
    });
    return () => subscription.unsubscribe();
  }, []);
  return null;
};

// A link Add started and he left within seconds (closed the app, reloaded): finish it on
// the next open, once he's signed in. Cheap when there's nothing pending (no import).
const LinkJobResume = () => {
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session || (event !== 'INITIAL_SESSION' && event !== 'SIGNED_IN')) return;
      let pending = false;
      try { pending = !!localStorage.getItem('notehaven.mediaLinkJobs'); } catch { /* blocked storage */ }
      if (pending) void import('@/lib/media-add').then((m) => m.resumeLinkJobs()).catch(() => undefined);
    });
    return () => subscription.unsubscribe();
  }, []);
  return null;
};

const AppInner = () => {
  useEffect(() => {
    // Drop the Supabase API responses the old service worker runtime-cached
    // (UX-35). Cache Storage only — never user data in the database.
    if ('caches' in window) caches.delete('supabase-api-cache').catch(() => undefined);
    // Inter is self-hosted now; the old Google Fonts runtime cache is dead weight.
    if ('caches' in window) caches.delete('google-fonts-cache').catch(() => undefined);

    const savedColorTheme = getCurrentTheme();
    const apply = () => {
      const mode = resolveMode(getStoredMode());
      document.documentElement.classList.toggle('dark', mode === 'dark');
      applyTheme(savedColorTheme, mode);
      // applyTheme rewrites --primary etc.; re-assert any custom accent/radius.
      applyPreferencesToDOM(getCachedPrefs());
    };
    apply();

    // When mode is "system", track OS light/dark changes live.
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => { if (getStoredMode() === 'system') apply(); };
    mq?.addEventListener?.('change', onChange);
    return () => mq?.removeEventListener?.('change', onChange);
  }, []);
  const location = useLocation();
  // Every navigation looks for a new version (and applies a deferred one if it's safe now).
  useEffect(() => { onRouteChange(); }, [location.pathname]);
  // After an automatic update reload, say so once.
  useEffect(() => {
    if (consumeUpdatedFlag()) toast({ title: 'Updated to the latest version' });
  }, []);
  // Warm his four daily pages once he's signed in: hover prefetch never fires on a phone.
  useEffect(() => {
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) return;
      // The page he opened starts its data now, alongside its chunk (a cold /media waited ~1.9 s for
      // MediaNext's chunks before asking for the wall). Then his daily pages warm after the first render.
      warmRouteData(window.location.pathname);
      prefetchWhenIdle(['/media', '/library', '/notes', '/vault']);
    });
  }, []);
  // Suspense sits OUTSIDE the keyed div. Inside it, every route change mounted a
  // brand-new boundary, and a new boundary always shows its fallback, so the first
  // visit to a page blanked the whole screen, sidebar included. Out here the
  // boundary is already showing a page, so the router's transition keeps the old
  // page up until the new chunk is in; the key still replays the entrance.
  return (
    <>
    <RouteProgress />
    <Suspense fallback={<RouteFallback />}>
      <div key={location.pathname} className="animate-route relative z-10">
        <Routes location={location}>
          <Route path="/" element={<Index />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<SignUp />} />
          <Route path="/check-email" element={<CheckEmail />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/notes/share/:shareId" element={<SharedNote />} />
          <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
          <Route path="/prompts" element={<ProtectedRoute><Library /></ProtectedRoute>} />
          <Route path="/library" element={<ProtectedRoute><Library /></ProtectedRoute>} />
          <Route path="/media" element={<ProtectedRoute><MediaNext /></ProtectedRoute>} />
          {/* Old addresses keep working: the wall's preview address, and the retired old page. */}
          <Route path="/media/wall" element={<Navigate to="/media" replace />} />
          <Route path="/media/classic" element={<Navigate to="/media" replace />} />
          <Route path="/tasks" element={<ProtectedRoute><Tasks /></ProtectedRoute>} />
          <Route path="/notes" element={<ProtectedRoute><Notes /></ProtectedRoute>} />
          <Route path="/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
          <Route path="/birthdays" element={<ProtectedRoute><Birthdays /></ProtectedRoute>} />
          <Route path="/tags" element={<ProtectedRoute><TagsIndex /></ProtectedRoute>} />
          <Route path="/tags/:tagName" element={<ProtectedRoute><TagView /></ProtectedRoute>} />
          <Route path="/ledger" element={<ProtectedRoute><MoneyLedger /></ProtectedRoute>} />
          <Route path="/subscriptions" element={<ProtectedRoute><Subscriptions /></ProtectedRoute>} />
          <Route path="/calendar" element={<ProtectedRoute><Calendar /></ProtectedRoute>} />
          <Route path="/vault" element={<ProtectedRoute><Vault /></ProtectedRoute>} />
          <Route path="/bucket-list" element={<ProtectedRoute><BucketList /></ProtectedRoute>} />
          <Route path="/wishlist" element={<ProtectedRoute><Wishlist /></ProtectedRoute>} />
          <Route path="/recipes" element={<ProtectedRoute><Recipes /></ProtectedRoute>} />
          <Route path="/work" element={<ProtectedRoute><Work /></ProtectedRoute>} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </div>
    </Suspense>
    </>
  );
};

// Reads preferences to drive motion + the ambient backdrop, then mounts the
// router. Kept separate so it sits *inside* PreferencesProvider.
const AppShell = () => {
  const { prefs } = usePreferences();
  return (
    <MotionConfig reducedMotion={prefs.reducedMotion ? 'always' : 'user'}>
      <Toaster />
      {prefs.backgroundEffects && <AuroraBackdrop />}
      <BrowserRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <CommandPalette />
        <AppInner />
      </BrowserRouter>
    </MotionConfig>
  );
};

const App = () => (
  // The Media wall's queries are kept on this device between visits (lib/query-persist:
  // listed keys only, tied to his user id, cleared on sign-out, dropped when PERSIST_SHAPE changes).
  <PersistQueryClientProvider client={queryClient} persistOptions={{
    persister: wallPersister, maxAge: PERSIST_MAX_AGE_MS, buster: PERSIST_SHAPE,
    dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
  }} onSuccess={() => { void refreshRestoredQueries(queryClient); }}>
    <AuthProvider>
      <QueryCacheAuthReset />
      <LinkJobResume />
      <PreferencesProvider>
        <SidebarProvider>
          <TooltipProvider delayDuration={200}>
            <AppShell />
          </TooltipProvider>
        </SidebarProvider>
      </PreferencesProvider>
    </AuthProvider>
  </PersistQueryClientProvider>
);

export default App;
