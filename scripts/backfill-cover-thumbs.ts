/**
 * S4 · one-off: make the 400 px wall thumbnail for every cover already in NoteHaven
 * storage (media-covers/<sha>.<ext> → media-covers/thumbs/<sha>.w400.jpg). New covers
 * get theirs from the browser when they're copied (lib/cover-thumb-make.ts); this
 * catches up the ones copied before that existed.
 *
 *   npm i --no-save sharp                         # once; not a project dependency
 *   npx tsx scripts/backfill-cover-thumbs.ts      # dry run: counts and MB, writes nothing
 *   npx tsx scripts/backfill-cover-thumbs.ts --write
 *
 * Reads media_tracker (cover_image only) and the bucket; writes ONLY new objects under
 * thumbs/ (upsert false: an existing thumbnail is never replaced, nothing is deleted).
 * It never writes media_tracker or any other table. The original stays the fallback:
 * the wall loads the original whenever a thumbnail is missing.
 * Prints counts only (no titles). Needs SUPABASE_SERVICE_ROLE_KEY in .env.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { coverKeyOf } from '../src/lib/cover-thumb';
import { thumbKeyFor, jpegSize, MAX_THUMB_BYTES, MAX_THUMB_WIDTH, MAX_THUMB_HEIGHT, THUMB_PREFIX } from '../supabase/functions/media-search/cover-thumb';

// --- env (same loader the other scripts use) --------------------------------
const envFile = readFileSync(resolve(process.cwd(), '.env'), 'utf-8');
for (const line of envFile.split('\n')) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  const eq = t.indexOf('=');
  if (eq === -1) continue;
  const k = t.slice(0, eq).trim();
  if (!process.env[k]) process.env[k] = t.slice(eq + 1).trim();
}
const url = process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error('Need VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env');
  process.exit(1);
}
const WRITE = process.argv.includes('--write');
const BUCKET = 'media-covers';
const PAGE = 1000;
const CONCURRENCY = 4;

type Sharp = (input: Buffer) => {
  rotate(): ReturnType<Sharp>;
  resize(o: object): ReturnType<Sharp>;
  flatten(o: object): ReturnType<Sharp>;
  jpeg(o: object): ReturnType<Sharp>;
  toBuffer(): Promise<Buffer>;
};

async function loadSharp(): Promise<Sharp> {
  try {
    const m = await import('sharp' as string);
    return (m.default ?? m) as Sharp;
  } catch {
    console.error('sharp is not installed. Run: npm i --no-save sharp');
    process.exit(1);
  }
}

const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });

/** Every distinct bucket key a title shows (all users: it's one bucket). */
async function coverKeysInUse(): Promise<Set<string>> {
  const keys = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('media_tracker').select('id, cover_image')
      .not('cover_image', 'is', null).order('id').range(from, from + PAGE - 1);
    if (error) throw new Error(`media_tracker read failed: ${error.message}`);
    for (const r of data ?? []) {
      const k = coverKeyOf(r.cover_image as string);
      if (k) keys.add(k);
    }
    if (!data || data.length < PAGE) return keys;
  }
}

async function listFolder(prefix: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage.from(BUCKET).list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`bucket list failed: ${error.message}`);
    for (const o of data ?? []) {
      if (o.id) out.set(o.name, Number((o.metadata as { size?: number } | null)?.size ?? 0));
    }
    if (!data || data.length < PAGE) return out;
  }
}

async function makeThumb(sharp: Sharp, input: Buffer): Promise<Buffer | null> {
  for (const quality of [80, 60]) {
    const out = await sharp(input).rotate()
      .resize({ width: 400, height: MAX_THUMB_HEIGHT, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#000000' })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    const size = jpegSize(new Uint8Array(out));
    if (size && size.width <= MAX_THUMB_WIDTH && size.height <= MAX_THUMB_HEIGHT && out.length <= MAX_THUMB_BYTES) return out;
  }
  return null;
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

async function main() {
  const sharp = await loadSharp();
  const inUse = await coverKeysInUse();
  const originals = await listFolder('');
  const thumbs = await listFolder(THUMB_PREFIX.replace(/\/$/, ''));
  const todo = [...inUse].filter((k) => originals.has(k) && !thumbs.has(thumbKeyFor(k)!.slice(THUMB_PREFIX.length)));
  const missingObjects = [...inUse].filter((k) => !originals.has(k)).length;
  console.log(`${WRITE ? 'WRITE' : 'DRY RUN'} · covers in use: ${inUse.size} · originals missing from the bucket: ${missingObjects} · thumbnails already there: ${inUse.size - missingObjects - todo.length} · to make: ${todo.length}`);

  let inBytes = 0, outBytes = 0, made = 0, stored = 0, existed = 0;
  const failed: Record<string, number> = {};
  const fail = (why: string) => { failed[why] = (failed[why] ?? 0) + 1; };
  let next = 0;
  async function worker() {
    while (next < todo.length) {
      const key = todo[next++];
      const dl = await supabase.storage.from(BUCKET).download(key);
      if (dl.error || !dl.data) { fail('download'); continue; }
      const input = Buffer.from(await dl.data.arrayBuffer());
      inBytes += input.length;
      let thumb: Buffer | null = null;
      try { thumb = await makeThumb(sharp, input); } catch { thumb = null; }
      if (!thumb) { fail('resize'); continue; }
      made += 1;
      outBytes += thumb.length;
      if (WRITE) {
        const { error } = await supabase.storage.from(BUCKET)
          .upload(thumbKeyFor(key)!, thumb, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
        if (!error) stored += 1;
        else if (/already exists|duplicate/i.test(error.message)) existed += 1;
        else fail('upload');
      }
      if ((made + Object.values(failed).reduce((a, b) => a + b, 0)) % 100 === 0) process.stdout.write(`  ${made} made…\n`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  console.log(`made: ${made} · originals read: ${mb(inBytes)} · thumbnails: ${mb(outBytes)} (avg ${made ? Math.round(outBytes / made / 1024) : 0} KB)`);
  if (WRITE) console.log(`stored: ${stored} · already there: ${existed}`);
  console.log(`failed: ${JSON.stringify(failed)}`);
  if (!WRITE) console.log('Nothing was written. Run with --write to store them.');
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
