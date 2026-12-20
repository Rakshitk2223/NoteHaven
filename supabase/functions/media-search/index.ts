// media-search: the Media v2 actions (v2.ts) and the two cover writers (cover_copy, cover_thumb).
// The legacy q= / source= / batch { items } paths were removed in Unit B (2026-12-19): no client called them.
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleV2 } from './v2.ts';
import { createSourceFetch } from './source-fetch.ts';
import { COVER_BUCKET, copyCovers, coverCopyAllowed, MAX_ITEMS as MAX_COVER_ITEMS, type CopyDeps } from './cover-copy.ts';
import { MAX_THUMB_ITEMS, storeThumbs, type ThumbDeps } from './cover-thumb.ts';
import { handleRelated } from './related.ts';

// CORS. Set ALLOWED_ORIGINS to a comma-separated allow-list (e.g.
// "https://notehaven.example,http://localhost:8080"). Unset falls back to '*'
// so local development keeps working, but production should always set it.
const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || '')
  .split(',').map((o) => o.trim()).filter(Boolean);

function corsFor(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const allow = ALLOWED_ORIGINS.length === 0
    ? '*'
    : (ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]);
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
  };
}

/**
 * Require a real signed-in user, not just any valid project JWT.
 *
 * `verify_jwt = true` (supabase/config.toml) makes the platform reject requests
 * with no/!valid token — but the ANON key is itself a validly-signed JWT, and it
 * ships publicly in the browser bundle. Without this check, anyone who reads the
 * key out of the JS could still drive a function that holds the service-role key.
 *
 * The platform has already verified the signature by the time we get here, so we
 * only need to read the `role` claim. Anything other than `authenticated` — i.e.
 * the anon key — is refused.
 */
function isAuthenticatedUser(req: Request): boolean {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    // service_role: the maintenance scripts (backfill:metadata) call with the
    // service key. It is a secret, never shipped to browsers, so it is as
    // trustworthy as a signed-in user here (audit E-01).
    return (payload?.role === 'authenticated' && !!payload?.sub) || payload?.role === 'service_role';
  } catch {
    return false;
  }
}

/** The signed-in user's id (sub), or null for anon / service-role / malformed tokens. */
function userIdOf(req: Request): string | null {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload?.role === 'authenticated' && typeof payload?.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

/** Resolve A + AAAA. null or [] → cover_copy refuses the fetch ('dns_failed'): no resolution, no fetch. */
async function resolveHost(host: string): Promise<string[] | null> {
  const dns = (Deno as unknown as { resolveDns?: (h: string, t: 'A' | 'AAAA') => Promise<string[]> }).resolveDns;
  if (typeof dns !== 'function') return null;
  const [a, aaaa] = await Promise.allSettled([dns(host, 'A'), dns(host, 'AAAA')]);
  const got = [...(a.status === 'fulfilled' ? a.value : []), ...(aaaa.status === 'fulfilled' ? aaaa.value : [])];
  const notFound = (r: PromiseSettledResult<string[]>) => r.status === 'rejected' && /not ?found|NXDOMAIN|no data/i.test(String(r.reason));
  if (got.length) return got;
  return notFound(a) && notFound(aaaa) ? [] : null; // other errors (unsupported, permission): unknown
}

/** POST { action: 'cover_thumb', items: [{ key, jpeg (base64) }] } → { action, results } (S4; see cover-thumb.ts). */
async function handleCoverThumb(req: Request, supabase: SupabaseClient, cors: Record<string, string>, body: Record<string, unknown>): Promise<Response> {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  const userId = userIdOf(req);
  if (!userId) return json({ error: 'Sign in required' }, 401);
  if (!coverCopyAllowed(userId, Deno.env.get('COVER_COPY_USERS'))) return json({ action: 'cover_thumb', error: 'not_enabled' }, 403);
  const items = Array.isArray(body.items) ? (body.items as Array<{ key: unknown; jpeg: unknown }>).slice(0, MAX_THUMB_ITEMS) : [];
  if (!items.length) return json({ error: 'items required' }, 400);
  const deps: ThumbDeps = {
    // Only a copy THIS edge stored for him (his log row, first upload, not a dedupe):
    // media_tracker.cover_image is client-writable, so pointing a row at someone else's
    // cover must not let him supply that cover's thumbnail. Errors fail closed.
    ownsObject: async (uid, key) => {
      const copied = await supabase.from('media_cover_copies').select('id')
        .eq('user_id', uid).eq('object_key', key).eq('deduped', false).is('failure', null).limit(1);
      return !copied.error && !!copied.data?.length;
    },
    put: async (path, bytes) => {
      const { error } = await supabase.storage.from(COVER_BUCKET)
        .upload(path, bytes, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
      if (!error) return 'stored';
      const e = error as { statusCode?: string | number; message?: string };
      if (String(e.statusCode) === '409' || /already exists|duplicate/i.test(e.message || '')) return 'exists';
      throw error;
    },
  };
  return json({ action: 'cover_thumb', results: await storeThumbs(userId, items, deps) });
}

/** POST { action: 'cover_copy', items: [{ media_id, url }] } → { action, results }. */
async function handleCoverCopy(req: Request, supabase: SupabaseClient, cors: Record<string, string>, body: Record<string, unknown>): Promise<Response> {
  const userId = userIdOf(req);
  if (!userId) {
    return new Response(JSON.stringify({ error: 'Sign in required' }), { status: 401, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
  // Allow-list (secret COVER_COPY_USERS): unset or empty → nobody. Sign-up is
  // public and every copy spends Storage shared with the Vault.
  if (!coverCopyAllowed(userId, Deno.env.get('COVER_COPY_USERS'))) {
    return new Response(JSON.stringify({ action: 'cover_copy', error: 'not_enabled' }), { status: 403, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
  const items = Array.isArray(body.items) ? (body.items as Array<{ media_id: unknown; url: unknown }>).slice(0, MAX_COVER_ITEMS) : [];
  if (!items.length) {
    return new Response(JSON.stringify({ error: 'items required' }), { status: 400, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
  const storagePrefix = `${(Deno.env.get('SUPABASE_URL') || '').replace(/\/$/, '')}/storage/v1/object/public/${COVER_BUCKET}/`;
  const deps: CopyDeps = {
    fetch: (u, init) => fetch(u, init),
    resolve: resolveHost,
    owns: async (uid, mediaId) => {
      const { data } = await supabase.from('media_tracker').select('id').eq('id', mediaId).eq('user_id', uid).maybeSingle();
      return !!data;
    },
    put: async (key, bytes, mime) => {
      const { error } = await supabase.storage.from(COVER_BUCKET)
        .upload(key, bytes, { contentType: mime, cacheControl: '31536000', upsert: false });
      if (!error) return 'stored';
      const e = error as { statusCode?: string | number; message?: string };
      if (String(e.statusCode) === '409' || /already exists|duplicate/i.test(e.message || '')) return 'exists';
      throw error;
    },
    publicUrl: (key) => supabase.storage.from(COVER_BUCKET).getPublicUrl(key).data.publicUrl,
    reserve: async (row) => {
      const { data, error } = await supabase.from('media_cover_copies')
        .insert({ ...row, failure: 'in_progress' }).select('id').single();
      if (error || !data) throw error ?? new Error('no reservation'); // → no fetch
      return (data as { id: number }).id;
    },
    settle: async (id, outcome) => {
      const { error } = await supabase.from('media_cover_copies').update(outcome).eq('id', id);
      if (error) console.error('media_cover_copies settle:', error.message); // the reserved row stays in_progress
    },
    isOwnStorageUrl: (u) => !!storagePrefix && u.startsWith(storagePrefix),
  };
  const results = await copyCovers(userId, items, deps);
  return new Response(JSON.stringify({ action: 'cover_copy', results }), { headers: { ...cors, 'Content-Type': 'application/json' } });
}

// Cache writes (media_source_meta, in v2.ts). On unless EDGE_CACHE_WRITES=0, which
// `npm run edge:dev` sets: local runs use PROD data from a network that may block
// sources, so their thinner answers stay out.
const CACHE_WRITES = Deno.env.get('EDGE_CACHE_WRITES') !== '0';

// Keep a post-response write alive on the hosted runtime (a no-op locally).
function inBackground(p: Promise<unknown>): void {
  (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(p);
}

// ---------------------------------------------------------------------------
// Per-source pacing, timeout, 429 handling and breaker: source-fetch.ts
// ---------------------------------------------------------------------------
// Every upstream call goes through this one instance, so they share one queue
// and one breaker per source per isolate.
const pacedFetch = createSourceFetch();

Deno.serve(async (req) => {
  const corsHeaders = corsFor(req);
  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // Signed-in users only — the anon key is public, so a valid signature alone
  // proves nothing about who is calling.
  if (!isAuthenticatedUser(req)) return json({ error: 'Sign in required' }, 401);

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // GET ?action=search|search_batch|find|detail|detail_batch (v2.ts).
    // req.signal: when the caller goes away, its upstream calls stop too.
    const url = new URL(req.url);
    const action = url.searchParams.get('action');
    const v2Deps = { supabase, pacedFetch, env: (k: string) => Deno.env.get(k) || '', cacheWrites: CACHE_WRITES, signal: req.signal, waitUntil: inBackground };
    // GET ?action=related&source&id — "More like this" (related.ts): read-only, only for a work he has linked.
    if (action === 'related') {
      return await handleRelated(url, corsHeaders, {
        userId: userIdOf(req),
        pacedFetch,
        owns: async (uid, source, id) => {
          const { data, error } = await supabase.from('media_tracker').select('id')
            .eq('user_id', uid).eq('source', source).eq('source_id', id).limit(1);
          return !error && !!data?.length;
        },
      });
    }
    if (action) return await handleV2(action, url, corsHeaders, v2Deps);

    // POST { action: 'cover_copy' | 'cover_thumb' | 'search_batch', … }
    if (req.method === 'POST') {
      const body = await req.clone().json().catch(() => null) as Record<string, unknown> | null;
      if (body?.action === 'cover_copy') return await handleCoverCopy(req, supabase, corsHeaders, body);
      if (body?.action === 'cover_thumb') return await handleCoverThumb(req, supabase, corsHeaders, body);
      // The reader import's new titles travel in the body, never the URL (request logs keep URLs).
      if (body?.action === 'search_batch') {
        const inner = new URL(url.origin + url.pathname);
        inner.searchParams.set('items', typeof body.items === 'string' ? body.items : JSON.stringify(body.items ?? []));
        if (body.limit != null) inner.searchParams.set('limit', String(body.limit));
        return await handleV2('search_batch', inner, corsHeaders, v2Deps);
      }
    }

    return json({ error: 'action is required (search, search_batch, find, detail, detail_batch, cover_copy or cover_thumb)' }, 400);
  } catch (error) {
    // Log the detail server-side; never return it to the caller.
    console.error('Error:', error);
    return json({ error: 'Internal server error' }, 500);
  }
});
