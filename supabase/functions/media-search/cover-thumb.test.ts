import { describe, it, expect } from 'vitest';
import { jpegSize, storeThumbs, thumbKeyFor, MAX_THUMB_BYTES, type ThumbDeps } from './cover-thumb';

const SHA = 'a'.repeat(64);
/** A minimal JPEG: SOI, an APP0 segment, then a SOF0 with the given size. */
function jpeg(width: number, height: number, pad = 0): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, ...new Array(9).fill(0)];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, ...new Array(pad).fill(0), 0xff, 0xd9]);
}
const b64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
function deps(owned = true) {
  const stored: string[] = [];
  const d: ThumbDeps = {
    ownsObject: async () => owned,
    put: async (path) => { if (stored.includes(path)) return 'exists'; stored.push(path); return 'stored'; },
  };
  return { d, stored };
}

describe('cover_thumb (S4): small copies of his own covers, add only', () => {
  it('maps an original key to thumbs/<sha>.w400.jpg; anything else is refused', () => {
    expect(thumbKeyFor(`${SHA}.png`)).toBe(`thumbs/${SHA}.w400.jpg`);
    for (const k of ['../x.png', `${SHA}.svg`, `thumbs/${SHA}.w400.jpg`, 'abc.jpg', '']) expect(thumbKeyFor(k)).toBeNull();
  });

  it('reads a JPEG frame size; non-JPEG bytes are null', () => {
    expect(jpegSize(jpeg(400, 600))).toEqual({ width: 400, height: 600 });
    expect(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(jpegSize(new TextEncoder().encode('<svg/>'))).toBeNull();
  });

  it('stores a valid thumbnail once; a second time is "existed", never replaced', async () => {
    const { d, stored } = deps();
    const r1 = await storeThumbs('u', [{ key: `${SHA}.jpg`, jpeg: b64(jpeg(400, 600)) }], d);
    const r2 = await storeThumbs('u', [{ key: `${SHA}.jpg`, jpeg: b64(jpeg(400, 600)) }], d);
    expect(r1).toEqual([{ key: `${SHA}.jpg`, ok: true, existed: false }]);
    expect(r2).toEqual([{ key: `${SHA}.jpg`, ok: true, existed: true }]);
    expect(stored).toEqual([`thumbs/${SHA}.w400.jpg`]);
  });

  it('refuses: not his object, not a JPEG, too wide, too heavy, a bad key', async () => {
    expect((await storeThumbs('u', [{ key: `${SHA}.jpg`, jpeg: b64(jpeg(400, 600)) }], deps(false).d))[0]).toMatchObject({ ok: false, reason: 'not_owner' });
    const { d, stored } = deps();
    const out = await storeThumbs('u', [
      { key: `${SHA}.jpg`, jpeg: b64(new TextEncoder().encode('<html>')) },
      { key: `${SHA}.jpg`, jpeg: b64(jpeg(2000, 3000)) },
      { key: `${SHA}.jpg`, jpeg: b64(jpeg(400, 600, MAX_THUMB_BYTES)) },
      { key: '../../etc', jpeg: b64(jpeg(400, 600)) },
      { key: `${SHA}.jpg`, jpeg: 42 },
    ], d);
    expect(out.map((r) => (r.ok ? 'ok' : r.reason))).toEqual(['not_jpeg', 'too_large', 'too_large', 'bad_key', 'not_jpeg']);
    expect(stored).toEqual([]);
  });

  it('a store error is reported, never thrown', async () => {
    const d: ThumbDeps = { ownsObject: async () => true, put: async () => { throw new Error('boom'); } };
    expect((await storeThumbs('u', [{ key: `${SHA}.jpg`, jpeg: b64(jpeg(400, 600)) }], d))[0]).toMatchObject({ ok: false, reason: 'store_failed' });
  });
});
