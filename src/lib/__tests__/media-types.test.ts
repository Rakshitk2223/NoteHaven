import { afterEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_TYPE_NAMES, familyOf, findType, isKnownType, isReadingType, isWatchingType, kindOf,
  inferType, readingTypeNames, setCustomTypes, sourcesFor, toneOf, typeDef, typeNames,
} from '@/lib/media-types';
import { typeFit } from '@/lib/media-match';
import { coverFitsType } from '@/lib/cover-medium';
import { computeProgress } from '@/lib/media-progress';
import { normalizeMediaItem, progressFieldOf, type MediaItem } from '@/components/media/types';
import { typeBadgeSoft } from '@/components/media/media-style';

afterEach(() => setCustomTypes([]));

describe('built-in types', () => {
  it('are the eight the database knows', () => {
    expect([...BUILTIN_TYPE_NAMES].sort()).toEqual(['Anime', 'JDrama', 'KDrama', 'Manga', 'Manhua', 'Manhwa', 'Movie', 'Series']);
  });

  it('split into reading, watching and one-shot', () => {
    expect(BUILTIN_TYPE_NAMES.filter(isReadingType).sort()).toEqual(['Manga', 'Manhua', 'Manhwa']);
    expect(BUILTIN_TYPE_NAMES.filter(isWatchingType).sort()).toEqual(['Anime', 'JDrama', 'KDrama', 'Series']);
    expect(kindOf('Movie')).toBe('one-shot');
    expect(readingTypeNames().sort()).toEqual(['Manga', 'Manhua', 'Manhwa']);
  });

  it('match ignoring case', () => {
    expect(isReadingType('manhwa')).toBe(true);
    expect(findType(' ANIME ')?.name).toBe('Anime');
  });

  it('keep the per-type source order', () => {
    expect(sourcesFor('Manhwa')).toEqual(['anilist', 'mangaupdates', 'mangadex']);
    expect(sourcesFor('Manhua')).toEqual(['mangaupdates', 'anilist', 'mangadex']);
    // Same as the edge since Jikan left search.
    expect(sourcesFor('Manga')).toEqual(['anilist', 'mangaupdates', 'mangadex']);
    expect(sourcesFor('Anime')).toEqual(['anilist', 'tmdb']);
    for (const t of ['Series', 'KDrama', 'JDrama']) expect(sourcesFor(t)).toEqual(['tmdb', 'tvmaze']);
    expect(sourcesFor('Movie')).toEqual(['tmdb']);
  });
});

describe('a type nobody has defined', () => {
  it('has a defined shape under its own name', () => {
    expect(isKnownType('Donghua')).toBe(false);
    expect(typeDef('Donghua')).toEqual({ name: 'Donghua', kind: 'one-shot', family: null, tone: 'neutral' });
    for (const t of [null, undefined, '']) expect(typeDef(t).kind).toBe('one-shot');
  });

  it('never crashes or mislabels the callers', () => {
    expect(sourcesFor('Donghua').length).toBeGreaterThan(0);
    expect(typeFit({ medium: 'anime', format: 'ONA', country: 'CN' }, 'Donghua')).toBe('family');
    expect(coverFitsType('https://s4.anilist.co/file/anilistcdn/media/anime/cover/x.jpg', 'Donghua')).toBe(true);
    expect(progressFieldOf({ type: 'Donghua' })).toBeNull();
    expect(computeProgress({ type: 'Donghua', status: 'Watching' } as never, null)).toBeTruthy();
    expect(typeBadgeSoft('Donghua')).toBe('bg-muted text-muted-foreground');
  });

  it('survives a read as itself', () => {
    const row = { id: 1, user_id: 'u', title: 't', type: 'Donghua', status: 'Watching', created_at: '' } as MediaItem;
    expect(normalizeMediaItem(row).type).toBe('Donghua');
    expect(normalizeMediaItem({ ...row, type: '' }).type).toBe('Movie');
    expect(normalizeMediaItem({ ...row, status: 'Nope' }).status).toBe('Plan to Watch');
  });
});

describe('custom types', () => {
  const donghua = { name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['CN'], tone: 'amber' } as const;

  it('behave like a built-in once handed in', () => {
    setCustomTypes([donghua]);
    expect(typeNames()).toEqual([...BUILTIN_TYPE_NAMES, 'Donghua']);
    expect(isWatchingType('donghua')).toBe(true);
    expect(familyOf('Donghua')).toBe('anime');
    expect(toneOf('Donghua')).toBe('amber');
    expect(sourcesFor('Donghua')).toEqual(['anilist', 'tmdb']);
    expect(progressFieldOf({ type: 'Donghua' })).toBe('current_episode');
    expect(typeFit({ medium: 'anime', format: 'ONA', country: 'CN' }, 'Donghua')).toBe('exact');
    expect(typeFit({ medium: 'anime', format: 'TV', country: 'JP' }, 'Donghua')).toBe('family');
    expect(typeFit({ medium: 'comic', format: 'Manhua', country: 'CN' }, 'Donghua')).toBe('mismatch');
    expect(coverFitsType('https://s4.anilist.co/file/anilistcdn/media/manga/cover/x.jpg', 'Donghua')).toBe(false);
  });

  it("can't redefine a built-in, and blanks and repeats are ignored", () => {
    setCustomTypes([{ name: 'manga', kind: 'episodes', family: 'screen' }, { name: '  ', kind: 'chapters', family: 'comic' }, donghua, donghua]);
    expect(isReadingType('Manga')).toBe(true);
    expect(typeNames()).toEqual([...BUILTIN_TYPE_NAMES, 'Donghua']);
  });

  it('are replaced, not piled up', () => {
    setCustomTypes([donghua]);
    setCustomTypes([]);
    expect(isKnownType('Donghua')).toBe(false);
  });
});

describe('typeFit for the built-ins (unchanged)', () => {
  it('reading types', () => {
    expect(typeFit({ medium: 'comic', format: 'Manhwa', country: null }, 'Manhwa')).toBe('exact');
    expect(typeFit({ medium: 'comic', format: 'Manga', country: 'kr' }, 'Manhwa')).toBe('exact');
    expect(typeFit({ medium: 'comic', format: 'Manga', country: 'JP' }, 'Manhwa')).toBe('family');
    expect(typeFit({ medium: 'comic', format: null, country: 'TW' }, 'Manhua')).toBe('exact');
    expect(typeFit({ medium: 'novel', format: 'Novel', country: 'KR' }, 'Manhwa')).toBe('mismatch');
  });
  it('watching types', () => {
    expect(typeFit({ medium: 'anime', format: 'TV', country: 'JP' }, 'Anime')).toBe('exact');
    expect(typeFit({ medium: 'comic', format: 'Manga', country: 'JP' }, 'Anime')).toBe('mismatch');
    expect(typeFit({ medium: 'screen', format: 'TV', country: 'US' }, 'Series')).toBe('exact');
    expect(typeFit({ medium: 'screen', format: 'TV', country: 'KR' }, 'KDrama')).toBe('exact');
    expect(typeFit({ medium: 'screen', format: 'TV', country: 'US' }, 'JDrama')).toBe('family');
    expect(typeFit({ medium: 'screen', format: 'Movie', country: 'US' }, 'Movie')).toBe('exact');
    expect(typeFit({ medium: 'screen', format: 'TV', country: 'US' }, 'Movie')).toBe('family');
    expect(typeFit({ medium: 'anime', format: 'Movie', country: 'JP' }, 'Movie')).toBe('mismatch');
  });
});

describe('inferType', () => {
  it('comics by format, then country', () => {
    expect(inferType({ medium: 'comic', format: 'Manhwa', country: null })).toBe('Manhwa');
    expect(inferType({ medium: 'comic', format: 'Manga', country: 'KR' })).toBe('Manga');
    expect(inferType({ medium: 'comic', format: null, country: 'CN' })).toBe('Manhua');
    expect(inferType({ medium: 'comic', format: null, country: 'JP' })).toBe('Manga');
  });
  it('anime is Anime, unless he has a category for its country', () => {
    expect(inferType({ medium: 'anime', format: 'ONA', country: 'CN' })).toBe('Anime');
    setCustomTypes([{ name: 'Donghua', kind: 'episodes', family: 'anime', origin: ['CN'] }]);
    expect(inferType({ medium: 'anime', format: 'ONA', country: 'CN' })).toBe('Donghua');
    expect(inferType({ medium: 'anime', format: 'TV', country: 'JP' })).toBe('Anime');
  });
  it('screen: films are Movie, shows go by country', () => {
    expect(inferType({ medium: 'screen', format: 'Movie', country: 'KR' })).toBe('Movie');
    expect(inferType({ medium: 'screen', format: 'TV', country: 'KR' })).toBe('KDrama');
    expect(inferType({ medium: 'screen', format: 'TV', country: 'JP' })).toBe('JDrama');
    expect(inferType({ medium: 'screen', format: 'TV', country: 'US' })).toBe('Series');
    expect(inferType({ medium: 'screen', format: 'TV', country: null })).toBe('Series');
  });
  it('a medium no category takes is null (the UI asks)', () => {
    expect(inferType({ medium: 'novel', format: 'Novel', country: 'KR' })).toBeNull();
    expect(inferType({ medium: 'other', format: null, country: null })).toBeNull();
  });
});
